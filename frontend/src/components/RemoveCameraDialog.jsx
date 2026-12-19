import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { bold, boldParts } from '../lib/i18nParts.jsx';

// #554/#1076: the list and edit screen must describe the same permanent deletion.
export default function RemoveCameraDialog({ camera, error, busy, onClose, onConfirm }) {
  const t = useT();
  return (
    <Modal title={t('removeCamera.title')} placement="top" error={error} onClose={() => { if (!busy) onClose(); }}>
      <p style={{ marginTop: 0 }}>
        {boldParts(t('removeCamera.intro', { name: bold(camera.name ?? '') }))}
      </p>
      <ul style={{ margin: '0 0 12px', paddingLeft: 20 }}>
        <li>{t('removeCamera.bedTransitions')}</li>
        <li>{t('removeCamera.activityHistory')}</li>
        <li>{t('removeCamera.alerts')}</li>
        <li>{t('removeCamera.recordings')}</li>
        <li>{t('removeCamera.eventLog')}</li>
      </ul>
      <p>
        {t('removeCamera.nights')}
      </p>
      <p>{boldParts(t('removeCamera.warning', { question: bold(t('removeCamera.areYouSure')) }))}</p>
      <ModalActions>
        <button className="btn btn-secondary" type="button" onClick={onClose} disabled={busy}>{t('removeCamera.cancel')}</button>
        <button className="btn btn-danger" type="button" onClick={onConfirm} disabled={busy}>
          {busy ? t('removeCamera.removing') : t('removeCamera.remove')}
        </button>
      </ModalActions>
    </Modal>
  );
}
