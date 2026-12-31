import { Check } from 'lucide-react';
import { useT } from '../lib/I18nContext.jsx';

// The receipt that says a night's correction landed: your times, read back, with a way in to change
// them.
//
// ⚠️ IT LIVES HERE, IN ONE PLACE, ON PURPOSE. It is shown from two screens — the child's page, where
// the morning prompt turns into a receipt, and the sleep detail page, where saving a correction now
// returns you. Written out twice it would be free to drift, and this is user-facing copy asserting
// that something was recorded: the two halves disagreeing is exactly the kind of defect that is
// invisible in review.
//
// The wording is load-bearing rather than decorative. The first version of the morning prompt simply
// vanished on save, which is indistinguishable from having failed — the owner's report was "it then
// disappeared and the card didn't update". A confirmation that names the times back, with a way to
// correct them, is what makes a success visible and a mistake fixable.
//
// `nobodyInBed`: "no one was in the bed" carries no times at all, so it needs its own line (issue: the
// "no one was in the bed" plan, R4/R9 — this is also what an OLDER client, which has never heard of the
// flag, falls back to when reading a flagged reviewCardState response; additive fields degrade gracefully
// to that, not to nothing).
//
// ★ IT READS BACK ONLY WHAT THE PERSON ANSWERED (2026-10-27, the one-question review). `inBedAt`,
// `onsetAt` and `wakeAt` are the RAW answers (the review's `true_*` values), not the resolved times this
// used to take (theirs where they gave one, otherwise the detector's). The review now asks only when the
// child got up, so a wake-only answer must read "You said up at 6:37." and not also quote an asleep time
// the person never gave: the receipt is a statement about what THEY said, and reading the detector's guess
// back as if it were theirs is the confusion the one-question screen exists to remove. The cost is
// accepted: an old review that holds all three still reads all three, in order.
//
// `embedded`: the receipt sits INSIDE the child page's night card (MorningReviewCard.jsx) rather than being a card of its
// own, so it takes that card's flat dark styling (`.night__review`) and not `.card review-card`. Same words either way;
// that is the whole point of keeping one component.
//
// Translations (#1282, phase 2d-1): the words are in locales/en.json (reviewReceipt.*). What they read back is up to three clauses
// ("in bed 7:20 pm", "asleep ...", "up at ...") joined with ", " inside one sentence: each clause is a phrase of its own with the time
// as its placeholder, and the sentence takes them as {parts}. The ", " that joins them is a list separator (phase 3 decides how a list
// is joined in each language). A translator cannot reorder the clauses, only word them and the sentence around them.
export default function ReviewReceipt({ onsetAt, wakeAt, inBedAt, nobodyInBed, fmtTime, onOpen, embedded = false }) {
  const t = useT();
  const said = [
    inBedAt && t('reviewReceipt.part.inBed', { time: fmtTime(inBedAt) }),
    onsetAt && t('reviewReceipt.part.asleep', { time: fmtTime(onsetAt) }),
    wakeAt && t('reviewReceipt.part.upAt', { time: fmtTime(wakeAt) }),
  ].filter(Boolean);
  return (
    <div className={embedded ? 'night__review night__review--done' : 'card review-card review-card--done'}>
      <button type="button" className="review-card__body" onClick={onOpen}>
        <span className="review-card__icon review-card__icon--done"><Check size={20} /></span>
        <span className="review-card__text">
          <span className="card-title">{t('reviewReceipt.title')}</span>
          <span className="camera-tile__sub">
            {nobodyInBed
              ? t('reviewReceipt.nobodyInBed')
              : said.length
                ? t('reviewReceipt.said', { parts: said.join(', ') })
                : t('reviewReceipt.saved')}
          </span>
        </span>
        <span className="review-card__go" aria-hidden="true">›</span>
      </button>
    </div>
  );
}
