import { ChevronRight, Cctv, Moon } from 'lucide-react';
import Avatar from './Avatar.jsx';
import ScoreRing from './ScoreRing.jsx';
import { ageLabel } from '../lib/age.js';
import { fmtDur } from '../lib/duration.js';
import { useLiveSleep } from '../lib/useLiveSleep.js';
import { scoreOf, scoreLabel, bandOf, bandWord } from '../lib/sleepScoreText.js';
import { useT } from '../lib/I18nContext.jsx';

// Words (#1282, phase 2c): every phrase here reads from the word files. LEFT ENGLISH, on purpose, because each is formatting or a
// shared helper that belongs to another phase: the child's age ("5 months", lib/age.js: a later phase). The duration
// ("8h 12m", lib/duration.js) reads the word files since phase 3b. The band word and the spoken score ("Good", "82, Good": lib/sleepScoreText.js, shared with the sleep
// screens) are given this `t` since phase 2d-2. Each sits inside a sentence of ours as a {placeholder}.
export default function ChildListCard({ child, cameraCount, onOpen }) {
  const t = useT();
  const data = useLiveSleep(child.id, { refreshMs: null });
  const age = ageLabel(child.birthday);
  // The camera count is a plural phrase, and the age joins it through a phrase of its own, so a language can order and join them.
  const cameras = t('childList.cameras', { count: cameraCount });
  const meta = age ? t('childList.metaWithAge', { cameras, age }) : cameras;
  const night = data?.scope === 'off' ? null : data?.night;
  // Children list sleep: a missing duration cannot truthfully become a nightly total.
  const hasSleep = night?.status === 'ok' && night.asleep_minutes != null;
  const tonight = data?.scope === 'tonight' || night?.in_progress;
  const caption = tonight ? t('childList.tonightSoFar') : t('childList.lastNight');
  const duration = hasSleep ? t('childList.asleep', { duration: fmtDur(night.asleep_minutes, t) }) : '';
  const score = hasSleep && !tonight ? scoreOf(night) : null;
  const word = score ? (score.early_estimate ? t('childList.early') : bandWord(score, t)) : null;
  // `child.name ?? ''`: the translator leaves a literal {name} in the text when the value is missing, where the old template
  // printed "undefined"; a child always has a name, so this is only the guard the lesson of 2a asks for.
  const name = child.name ?? '';
  const label = hasSleep
    ? (score
      ? t('childList.labelWithScore', { name, meta, caption, duration, score: scoreLabel(score, t) })
      : t('childList.label', { name, meta, caption, duration }))
    : undefined;

  // No ring on the card (owner, 2026-11-15): the child's colour is drawn around the PHOTO only, by Avatar.
  return (
    <button
      type="button"
      className="child-card"
      onClick={onOpen}
      aria-label={label}
    >
      <span className="child-card__top">
        <Avatar name={child.name} src={child.photo} color={child.color} size={64} />
        <span className="child-card__id">
          <span className="child-card__name">{child.name}</span>
          <span className="child-card__meta"><Cctv size={13} aria-hidden="true" />{meta}</span>
        </span>
        <ChevronRight size={20} className="child-card__chev" aria-hidden="true" />
      </span>
      {hasSleep && (
        <span className="child-card__sleep">
          <span className="child-card__sleep-copy">
            <span className="child-card__sleep-caption"><Moon size={14} aria-hidden="true" />{caption}</span>
            <span className="child-card__sleep-duration">{duration}</span>
          </span>
          {score && (
            <span className="child-card__score">
              <ScoreRing value={score.score} size="sm" surface="card" band={bandOf(score)} />
              {word && <span className="child-card__score-word">{word}</span>}
            </span>
          )}
        </span>
      )}
    </button>
  );
}
