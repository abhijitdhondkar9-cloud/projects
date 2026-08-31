'use client';


import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { getReport } from '@/lib/api';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import ScoreGauge from '@/components/report/ScoreGauge';
import ReportCard from '@/components/report/ReportCard';
import Link from 'next/link';
import Logo from '@/components/ui/Logo';
import styles from './page.module.css';

export default function ReportPage() {
  const params = useParams();
  const router = useRouter();
  
  // Static export workaround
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
  const [report, setReport] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const fetchReport = async () => {
      if (!sessionId || sessionId === 'default') return;
      
      try {
        // Poll for report since it might take a while to generate after completion
        let retries = 30; // 30 retries * 2s = 60s timeout
        let data = null;
        
        while (retries > 0 && !data) {
          try {
            data = await getReport(sessionId);
          } catch (e) {
            if (e.status === 404 || e.message.includes('404') || e.message.includes('not found')) {
              retries -= 1;
              if (retries === 0) throw new Error("Report not found or not ready yet.");
              await new Promise(resolve => setTimeout(resolve, 2000)); // wait 2s
            } else {
              throw e;
            }
          }
        }
        
        setReport(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setIsLoading(false);
      }
    };

    fetchReport();
  }, [sessionId]);

  useEffect(() => {
    if (report && !isLoading) {
      if (typeof window !== 'undefined' && window.location.search.includes('print=true')) {
        setTimeout(() => window.print(), 500);
      }
    }
  }, [report, isLoading]);

  if (isLoading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.spinner}></div>
        <h2>Generating your comprehensive report...</h2>
        <p>Our AI is analyzing your answers for clarity, relevance, and technical depth.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.errorContainer}>
        <h2>Oops! Something went wrong.</h2>
        <p className={styles.errorMessage}>{error}</p>
        <Button onClick={() => router.push('/')}>Return Home</Button>
      </div>
    );
  }

  if (!report) return null;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div className={styles.headerContent}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <Link href="/" style={{ textDecoration: 'none' }}>
              <Logo size={32} showText={false} />
            </Link>
            <div>
              <h1 className={styles.title}>Interview Report</h1>
              <p className={styles.date}>{new Date(report.generated_at).toLocaleDateString()} • Session {sessionId.substring(0,8)}</p>
            </div>
          </div>
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => window.print()}>
              Save PDF
            </Button>
            <Button variant="secondary" onClick={() => router.push('/dashboard')}>
              Go to Dashboard
            </Button>
            <Button variant="primary" onClick={() => router.push('/onboarding')}>
              New Interview
            </Button>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        {/* Top Section: Score and Summary */}
        <div className={`${styles.topSection} ${styles.animateSlideUp}`}>
          <Card className={`${styles.scoreCard} ${styles.cardOverride}`}>
            <h3>Overall Performance</h3>
            <div className={styles.gaugeWrapper}>
              <ScoreGauge score={report.overall_score} size={200} strokeWidth={16} />
            </div>
            <div className={styles.scoreLabel}>
              {report.overall_score >= 8 ? 'Excellent' : report.overall_score >= 6 ? 'Good' : 'Needs Work'}
            </div>
          </Card>

          <Card className={`${styles.summaryCard} ${styles.cardOverride}`}>
            <h3>Executive Summary</h3>
            <p className={styles.summaryText}>{report.overall_summary}</p>
          </Card>
        </div>

        {/* Strengths & Improvements */}
        <div className={`${styles.analysisSection} ${styles.animateSlideUp} ${styles['delay-1']}`}>
          {/* Removed Key Strengths as per request */}

          <Card className={`${styles.improvementsCard} ${styles.cardOverride}`}>
            <h3 className={styles.amberText}>Areas for Improvement</h3>
            <ul className={styles.analysisList}>
              {report.improvements.map((item, i) => (
                <li key={i}>
                  <span className={styles.arrowIcon}>↑</span>
                  {item}
                </li>
              ))}
            </ul>
          </Card>
        </div>

        {/* Actionable Suggestions */}
        <Card className={`${styles.suggestionsCard} ${styles.cardOverride} ${styles.animateSlideUp} ${styles['delay-2']}`}>
          <h3>Actionable Recommendations</h3>
          <ol className={styles.suggestionsList}>
            {report.suggestions.map((suggestion, i) => (
              <li key={i}>
                <div className={styles.suggestionNumber}>{i + 1}</div>
                <div className={styles.suggestionText}>{suggestion}</div>
              </li>
            ))}
          </ol>
        </Card>

      </main>
    </div>
  );
}
