import { Component } from 'react';
import { useT } from '../lib/I18nContext.jsx';

// Without this, any render-time exception anywhere in the tree unmounts the whole app to a
// blank white screen with no way back except killing and relaunching - a serious failure for
// something meant to be glanced at half-asleep. This catches those, keeps the app process
// alive, and offers a one-tap reload. It also shows the actual error text (not just a generic
// message) so a recurrence on a device you can't open a console on is still diagnosable from a
// screenshot, rather than an information-free white screen.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Best-effort log for when a console *is* reachable (browser devtools / adb logcat).
    // eslint-disable-next-line no-console
    console.error('Uncaught render error:', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <CrashFallback error={error} />;
  }
}

// A function child can read the translator while the class keeps React's error-boundary lifecycle. In the running app this
// boundary sits OUTSIDE I18nProvider (App.jsx) on purpose, so a failure inside the provider can still show this screen: there
// useT() gives English. The words are in the file so that moving the boundary inside later is a one-line change, not a rewrite.
function CrashFallback({ error }) {
  const t = useT();
  return (
    <div className="crash-screen">
      <h1 className="crash-screen__title">{t('errorBoundary.title')}</h1>
      <p className="crash-screen__body">
        {t('errorBoundary.explanation')}
      </p>
      <button className="btn btn-primary crash-screen__btn" onClick={() => window.location.reload()}>
        {t('errorBoundary.reload')}
      </button>
      <details className="crash-screen__details">
        <summary>{t('errorBoundary.details')}</summary>
        <pre>{error.message || String(error)}{error.stack ? `\n\n${error.stack}` : ''}</pre>
      </details>
    </div>
  );
}
