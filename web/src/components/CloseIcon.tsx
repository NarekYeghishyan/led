/** Cross for close buttons. Drawn, not the "×" character: fonts place that one off the middle of a round button. */
export default function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 14 14" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ display: 'block', margin: 'auto' }}>
      <path d="M2 2l10 10M12 2L2 12" />
    </svg>
  );
}
