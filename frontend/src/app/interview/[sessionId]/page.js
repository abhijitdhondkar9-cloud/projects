'use client';


import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import useWebSocket from '@/hooks/useWebSocket';
import useAudioRecorder from '@/hooks/useAudioRecorder';
import useAudioPlayer from '@/hooks/useAudioPlayer';

import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import ProgressBar from '@/components/ui/ProgressBar';
import ConsentModal from '@/components/interview/ConsentModal';
import AudioWaveform from '@/components/interview/AudioWaveform';
import Editor from '@monaco-editor/react';
import Link from 'next/link';
import Logo from '@/components/ui/Logo';
import styles from './page.module.css';

export default function InterviewPage() {
  const params = useParams();
  const router = useRouter();
  
  // Static export workaround: if the route was statically generated as 'default', 
  // extract the actual sessionId from the URL pathname.
  const [sessionId, setSessionId] = useState(params.sessionId);
  useEffect(() => {
    if (params.sessionId === 'default' && typeof window !== 'undefined') {
      const pathParts = window.location.pathname.split('/');
      const actualId = pathParts[pathParts.length - 1];
      if (actualId && actualId !== 'default') {
        setSessionId(actualId);
      }
    }
  }, [params.sessionId]);
  
  const [showConsent, setShowConsent] = useState(true);
  const [sessionState, setSessionState] = useState('ready'); // ready, connecting, question, listening, evaluating, follow_up, completed
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [transcript, setTranscript] = useState('');

  const [avatarReaction, setAvatarReaction] = useState('neutral');
  const [fallbackMcq, setFallbackMcq] = useState(null);
  const [clarificationData, setClarificationData] = useState(null);
  const [selectedClarificationPoints, setSelectedClarificationPoints] = useState([]);
  const [code, setCode] = useState('');
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);

  const sendMessageRef = useRef(null);
  const disconnectRef = useRef(null);
  const { startRecording, stopRecording, isRecording, audioLevel, liveTranscript } = useAudioRecorder();
  const { initAudio, playAudio, stopAudio, isPlaying, frequencyData } = useAudioPlayer();

  const handleConsentAccept = () => {
    setShowConsent(false);
    initAudio();
  };

  const handleStartSession = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert("Microphone access is blocked by your browser. Please ensure you are using localhost or HTTPS.");
      return;
    }

    try {
      // Strictly enforce microphone connection before allowing the interview to start
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Release the test stream immediately; useAudioRecorder will handle the real stream later
      stream.getTracks().forEach(track => track.stop());
      
      initAudio();
      setSessionState('connecting');
      if (sendMessageRef.current) {
        sendMessageRef.current({ type: 'start' });
      }
    } catch (err) {
      console.warn("Microphone requirement check failed:", err.message);
      alert(`Microphone connection failed (${err.name}). The interview cannot proceed without it. Please connect a microphone and allow permissions.`);
    }
  };

  const handleEndSession = () => {
    if (confirm("Are you sure you want to end the interview early?")) {
      setSessionState('generating_report');
      if (sendMessageRef.current) {
        sendMessageRef.current({ type: 'cancel' });
      }
      stopRecording();
      stopAudio();
      // Do not disconnect or route here. Wait for the backend to send 'report_ready'.
    }
  };

  const handleDoneAnswering = () => {
    stopRecording();
    setSessionState('evaluating');
    if (sendMessageRef.current) {
      sendMessageRef.current({ type: 'end_answer', data: { code: code } });
    }
  };

  const handleToggleMute = () => {
    const next = !isMutedRef.current;
    isMutedRef.current = next;
    setIsMuted(next);
  };

  const isAudioPlayingRef = useRef(false);
  const shouldStartRecordingRef = useRef(false);
  const playTimeoutRef = useRef(null);
  const isPlayingRef = useRef(false);

  const startListening = useCallback(() => {
    setSessionState('listening');
    setAvatarReaction('neutral');
    startRecording((audioChunkBase64) => {
      // Don't send audio if candidate muted
      if (isMutedRef.current) return;
      if (sendMessageRef.current) {
        sendMessageRef.current({ type: 'audio_chunk', data: audioChunkBase64 });
      }
    });
  }, [startRecording]);

  // Sync isPlaying state to trigger recording start once audio ends
  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (isPlaying) {
      isAudioPlayingRef.current = true;
      if (playTimeoutRef.current) {
        clearTimeout(playTimeoutRef.current);
        playTimeoutRef.current = null;
      }
    } else {
      if (isAudioPlayingRef.current) {
        isAudioPlayingRef.current = false;
        if (shouldStartRecordingRef.current) {
          shouldStartRecordingRef.current = false;
          startListening();
        }
      }
    }
  }, [isPlaying, startListening]);

  // Synchronously handle incoming WebSocket messages to avoid React state batching race conditions
  const handleWebSocketMessage = useCallback((message) => {
    switch (message.type) {
      case 'question':
        setSessionState('question');
        setCurrentQuestion(message.data);
        setTranscript('');
        setCode(message.data.starter_code || '// Write your code here...\n');
        setAvatarReaction(message.data.reaction || 'neutral');
        
        // Play audio if available
        if (message.data.audio) {
          isAudioPlayingRef.current = true;
          playAudio(message.data.audio);
          
          // Safety fallback timeout: if audio fails to decode/start within 3 seconds, proceed to record
          if (playTimeoutRef.current) clearTimeout(playTimeoutRef.current);
          playTimeoutRef.current = setTimeout(() => {
            if (isAudioPlayingRef.current && !isPlayingRef.current) {
              console.warn("Audio playback fallback triggered: audio did not start playing within timeout.");
              isAudioPlayingRef.current = false;
              if (shouldStartRecordingRef.current) {
                shouldStartRecordingRef.current = false;
                startListening();
              }
            }
          }, 3000);
        } else {
          isAudioPlayingRef.current = false;
        }
        break;
      case 'follow_up':
        setSessionState(message.type);
        setCurrentQuestion(message.data);
        setTranscript('');
        setAvatarReaction(message.data.reaction || 'neutral');
        
        // Play audio if available
        if (message.data.audio) {
          isAudioPlayingRef.current = true;
          playAudio(message.data.audio);
          
          // Safety fallback timeout: if audio fails to decode/start within 3 seconds, proceed to record
          if (playTimeoutRef.current) clearTimeout(playTimeoutRef.current);
          playTimeoutRef.current = setTimeout(() => {
            if (isAudioPlayingRef.current && !isPlayingRef.current) {
              console.warn("Audio playback fallback triggered: audio did not start playing within timeout.");
              isAudioPlayingRef.current = false;
              if (shouldStartRecordingRef.current) {
                shouldStartRecordingRef.current = false;
                startListening();
              }
            }
          }, 3000);
        } else {
          isAudioPlayingRef.current = false;
        }
        break;
        
      case 'listening':
        // Defer microphone recording until audio playback completes
        if (isAudioPlayingRef.current) {
          shouldStartRecordingRef.current = true;
        } else {
          startListening();
        }
        break;
        
      case 'partial_transcript':
        setTranscript(message.data.text);
        break;
        
      case 'evaluating':
        setSessionState('evaluating');
        setAvatarReaction('neutral');
        stopRecording();
        break;
        
      case 'fallback_mcq':
        setSessionState('fallback_mcq');
        setFallbackMcq(message.data);
        setAvatarReaction(message.data.reaction || 'confused');
        stopRecording();
        break;
        
      case 'clarify_points':
        setSessionState('clarifying_answer');
        setClarificationData(message.data);
        setSelectedClarificationPoints([]);
        setAvatarReaction('confused');
        stopRecording();
        break;
        
      case 'generating_report':
        setSessionState('generating_report');
        setAvatarReaction('neutral');
        stopRecording();
        stopAudio();
        break;
        
      case 'next_question':
        // Handled by next 'question' message
        break;
        
      case 'report_ready':
        setSessionState('completed');
        stopRecording();
        stopAudio();
        if (disconnectRef.current) {
          disconnectRef.current();
        }
        router.push(`/report/${sessionId}`);
        break;
        
      case 'error':
        console.error("Session error:", message.data.message);
        break;
    }
  }, [playAudio, startListening, stopRecording, stopAudio, router, sessionId]);

  const { sendMessage, connectionState, disconnect } = useWebSocket(
    showConsent || sessionId === 'default' ? null : sessionId,
    handleWebSocketMessage
  );

  // Sync references to avoid circular dependency
  useEffect(() => {
    sendMessageRef.current = sendMessage;
    disconnectRef.current = disconnect;
  }, [sendMessage, disconnect]);

  // Clean up
  useEffect(() => {
    return () => {
      if (playTimeoutRef.current) {
        clearTimeout(playTimeoutRef.current);
      }
      stopRecording();
      stopAudio();
      disconnect();
    };
  }, [stopRecording, stopAudio, disconnect]);

  const isInterviewActive = sessionState !== 'ready' && sessionState !== 'connecting';

  return (
    <div className={styles.container}>
      {/* ── Consent Modal Overlay ── */}
      {showConsent && (
        <ConsentModal 
          onAccept={handleConsentAccept} 
          onDecline={() => router.push('/')} 
        />
      )}

      {/* ── Header ── */}
      <header className={styles.header}>
        <Link href="/" style={{ textDecoration: 'none' }}>
          <Logo size={28} />
        </Link>

        {/* Right side: Start button (ready) OR active controls (interview started) */}
        <div className={styles.headerRight}>
          {sessionState === 'ready' && (
            <button
              className={styles.startBtnHeader}
              onClick={handleStartSession}
              disabled={connectionState !== 'connected'}
            >
              <span className={styles.startBtnIcon}>▶</span>
              Start Interview
            </button>
          )}
          {sessionState === 'connecting' && (
            <span className={styles.connectingBadge}>Connecting…</span>
          )}
          {isInterviewActive && (
            <div className={styles.headerCallControls}>
              {/* Mute/Unmute */}
              <button
                className={`${styles.callIconBtnSm} ${isMuted ? styles.callIconMuted : styles.callIconActive}`}
                title={isMuted ? 'Unmute' : 'Mute'}
                onClick={handleToggleMute}
              >
                {isMuted ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="1" y1="1" x2="23" y2="23"/>
                    <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/>
                    <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/>
                    <line x1="12" y1="19" x2="12" y2="23"/>
                    <line x1="8" y1="23" x2="16" y2="23"/>
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                    <line x1="12" y1="19" x2="12" y2="23"/>
                    <line x1="8" y1="23" x2="16" y2="23"/>
                  </svg>
                )}
              </button>
              {/* End call */}
              <button className={styles.endCallBtn} onClick={handleEndSession} title="End Interview">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z"/>
                </svg>
                End
              </button>
            </div>
          )}
        </div>
      </header>

      {/* ── Main: AI Panel (no card wrapper — full bleed) ── */}
      <main className={styles.main}>
        <div className={styles.panels}>
          <div className={styles.aiPanel}>
            <div className={styles.aiAvatarWrapper}>
              <div className={`${styles.aiAvatarContainer} ${isPlaying ? styles.avatarSpeaking : ''}`}>
                <img src="/avatar_lady.png" alt="AI Interviewer" className={`${styles.avatarImage} ${styles.activeAvatar}`} />
                {isPlaying && (
                  <div className={styles.speakingIndicator}>
                    <span className={styles.speakingWave}></span>
                    <span className={styles.speakingWave}></span>
                    <span className={styles.speakingWave}></span>
                  </div>
                )}
              </div>
              <div className={styles.aiName}>AI Interviewer</div>
            </div>

            <div className={styles.aiStatus}>
              {sessionState === 'question'   && 'Speaking...'}
              {sessionState === 'follow_up'  && 'Asking follow-up...'}
              {sessionState === 'listening'  && (isMuted ? '🔇 Muted — unmute to speak' : 'Listening to you...')}
              {sessionState === 'evaluating' && 'Analyzing answer...'}
              {sessionState === 'generating_report' && 'Generating your report...'}
            </div>

            <div className={styles.waveformContainer}>
              {isPlaying && <AudioWaveform frequencyData={frequencyData} />}
            </div>
          </div>

          {/* ── Coding Window ── */}
          {currentQuestion?.question_type === 'coding' && (
            <div className={styles.codePanel}>
              <div className={styles.codeHeader}>
                <span className={styles.codeTitle}>Coding Environment</span>
                <span className={styles.codeLang}>Python</span>
              </div>
              <div className={styles.editorWrapper}>
                <Editor
                  height="100%"
                  defaultLanguage="python"
                  theme="vs-dark"
                  value={code}
                  onChange={(val) => setCode(val || '')}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 14,
                    wordWrap: 'on',
                    scrollBeyondLastLine: false,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </main>

      {/* ── MCQ / Clarify Overlays ── */}
      {sessionState === 'fallback_mcq' && fallbackMcq && (
        <div className={styles.mcqOverlay}>
          <div className={styles.mcqContainer}>
            <h3>{fallbackMcq.question}</h3>
            <div className={styles.mcqOptions}>
              {fallbackMcq.options.map(opt => (
                <button
                  key={opt.id}
                  className={styles.mcqButton}
                  onClick={() => {
                    if (sendMessageRef.current) {
                      sendMessageRef.current({ type: 'mcq_answer', data: opt.id });
                      setSessionState('evaluating');
                      setFallbackMcq(null);
                    }
                  }}
                >
                  <span className={styles.mcqLabel}>{opt.id}</span>
                  <span className={styles.mcqText}>{opt.text}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {sessionState === 'clarifying_answer' && clarificationData && (
        <div className={styles.mcqOverlay}>
          <div className={styles.mcqContainer}>
            <h3 style={{ marginBottom: '0.5rem' }}>I didn't quite catch that. Could you clarify what you meant?</h3>
            <p style={{ marginBottom: '1rem', color: 'var(--text-secondary)' }}>Select all that apply:</p>
            <div className={styles.mcqOptions}>
              {clarificationData.points.map((point, i) => (
                <label key={i} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', cursor: 'pointer', marginBottom: '8px', transition: 'all 0.2s' }}>
                  <input
                    type="checkbox"
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                    checked={selectedClarificationPoints.includes(point)}
                    onChange={(e) => {
                      if (point === "None of the above / I want to explain again") {
                        if (e.target.checked) setSelectedClarificationPoints([point]);
                        else setSelectedClarificationPoints([]);
                        return;
                      }
                      let newPoints = [...selectedClarificationPoints].filter(p => p !== "None of the above / I want to explain again");
                      if (e.target.checked) newPoints.push(point);
                      else newPoints = newPoints.filter(p => p !== point);
                      setSelectedClarificationPoints(newPoints);
                    }}
                  />
                  <span style={{ color: 'var(--text-primary)', fontSize: '1rem' }}>{point}</span>
                </label>
              ))}
            </div>
            <Button
              variant="primary"
              style={{ marginTop: '1rem', width: '100%', justifyContent: 'center' }}
              disabled={selectedClarificationPoints.length === 0}
              onClick={() => {
                if (sendMessageRef.current) {
                  sendMessageRef.current({ type: 'submit_clarification', data: selectedClarificationPoints });
                  setSessionState('evaluating');
                  setClarificationData(null);
                }
              }}
            >
              Submit Clarification
            </Button>
          </div>
        </div>
      )}

      {/* ── Footer: question + done button only when active ── */}
      {isInterviewActive && (
        <footer className={styles.footer}>
          <div className={styles.questionArea}>
            <div className={styles.questionHeader}>
              <span className={styles.questionNumber}>
                {currentQuestion ? `Question ${currentQuestion.index + 1}` : 'Initializing...'}
              </span>
            </div>
            <h2 className={styles.questionText}>
              {currentQuestion ? currentQuestion.text : 'Waiting for next question...'}
            </h2>
          </div>

          {/* Done Answering button only */}
          {sessionState === 'listening' && (
            <div className={styles.controls}>
              <button
                className={`${styles.callIconBtn}`}
                title="Done Answering"
                onClick={handleDoneAnswering}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
                <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#124633ff' }}>Done</span>
              </button>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}
