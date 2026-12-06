import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { initAppUpdate } from './bootstrapAppUpdate'
import App from './App.tsx'

const ArchiveGameOverPreview = lazy(() =>
  import('./devicePreview/ArchiveGameOverPreview.tsx').then((m) => ({
    default: m.ArchiveGameOverPreview,
  }))
);

const isArchiveGameOverPreview =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get('preview') === 'gameover';

if (!isArchiveGameOverPreview) {
  initAppUpdate('player');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isArchiveGameOverPreview ? (
      <Suspense fallback={<div style={{ color: '#e2e8f0', padding: '2rem' }}>加载终局预览…</div>}>
        <ArchiveGameOverPreview />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
