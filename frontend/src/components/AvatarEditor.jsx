import { Camera } from 'lucide-react';
import Avatar from './Avatar.jsx';
import { useT } from '../lib/I18nContext.jsx';

// A tappable avatar: the photo (or the initials on their colour) with a small camera badge at the bottom-right; tapping it
// opens the file picker. The same control on the child's settings, your own account, the caregiver form and the setup screens, so
// they all look alike. The badge is the round camera disc (owner, 2026-11-15; it had been a rounded square with a gold border,
// 2026-11-05), drawn in theme tokens in index.css so it reads in both themes.
//
// This is ONLY the picker. What happens with the file (resize, save now or hold until Save, the status text, the Remove
// button) stays with the page, because those differ: a child's photo and your own are saved through different requests, and
// a brand-new child holds its photo until the first save. `onChange` is the plain file-input change handler.
//
// Accessibility: the real <input type="file"> is invisible but covers the whole avatar, so a tap, a click and keyboard focus
// all land on it, and its aria-label gives it its name ("Add photo" / "Change photo"; the label's own text would be the
// initials). Keyboard focus draws a ring around the whole avatar (index.css); a click or tap draws none.
//
// Words (#1282, phase 1b): the two aria-labels go through t(). This control serves Account, the child's and the user's
// settings, the setup guide and FirstRun, and only FirstRun is translated so far: until phase 2, the other screens show this
// label in the person's language inside an English page. Known, and listed in docs/translating.md.
export default function AvatarEditor({ name, src, color, size = 88, onChange }) {
  const t = useT();
  const badge = Math.max(24, Math.round(size * 0.34));
  return (
    <label className="avatar-editor" style={{ width: size, height: size }}>
      <Avatar name={name} src={src} color={color} size={size} />
      <span className="avatar-editor__badge" aria-hidden="true" style={{ width: badge, height: badge }}>
        <Camera size={Math.round(badge * 0.58)} />
      </span>
      <input className="avatar-editor__input" type="file" accept="image/*" aria-label={src ? t('avatar.changePhoto') : t('avatar.addPhoto')} onChange={onChange} />
    </label>
  );
}
