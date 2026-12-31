import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader.jsx';
import { useT } from '../lib/I18nContext.jsx';

// What an address that matches no screen shows (#379). Before this the inner <Routes> in App.jsx had no
// catch-all, so a mistyped or stale link (a bookmark to a screen that was renamed, an old notification
// deep link) rendered the app chrome around a blank page, with nothing saying it was the address that was
// wrong. Deliberately small: one sentence and a way out. It does NOT try to tell "no such child/camera"
// from "still loading" for a real route with a missing id: that is a different problem (#375).
//
// No `back` on the header: a not-found page has no parent to go back to, so the logo (home) is the header's
// own way out, and the button below says the same thing in words.
export default function NotFound() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <>
      <AppHeader title={t('notFound.title')} />
      <main className="app-main">
        <div className="empty-state">
          <p style={{ marginTop: 0 }}>
            {t('notFound.explanation')}
          </p>
          <button className="btn btn-primary" type="button" onClick={() => navigate('/')}>{t('notFound.goLive')}</button>
        </div>
      </main>
    </>
  );
}
