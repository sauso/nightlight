import { useT } from '../lib/I18nContext.jsx';
import { bold, markedParts } from '../lib/i18nParts.jsx';

// Input for an API secret the server never sends back in full. When a value is already saved it shows
// a masked preview (Azure-style — enough to recognise which token it is) and the input starts empty:
// typing a new value replaces it, leaving it blank keeps the current one. type=password so a pasted
// token isn't shoulder-surfed; autoComplete off so password managers don't try to fill it.
//
// Translations (#1282, phase 2f-3): this field's OWN two phrases read the word files. Only the three push provider pages use it,
// so moving it with them leaves no English seam on those pages. `label`, `placeholder` and `hint` come from the caller, already
// translated. The masked preview is data (a fragment of the token): it goes into the sentence as a bolded value drawn in <code>.
// bold() turns a missing preview into '' (stripMarker), so a missing one prints nothing, as the old JSX did, never a literal {masked}.
export default function SecretField({ id, label, masked, isSet, value, onChange, placeholder, disabled, hint }) {
  const t = useT();
  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={onChange}
        placeholder={isSet ? t('secretField.keepCurrent') : placeholder || ''}
        disabled={disabled}
      />
      {isSet ? (
        <div className="camera-tile__sub" style={{ marginTop: 6 }}>
          {markedParts(t('secretField.saved', { masked: bold(masked) }), (text, key) => <code key={key}>{text}</code>)}
        </div>
      ) : hint ? (
        <div className="camera-tile__sub" style={{ marginTop: 6 }}>{hint}</div>
      ) : null}
    </div>
  );
}
