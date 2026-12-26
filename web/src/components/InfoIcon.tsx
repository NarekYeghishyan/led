/** "i" in a circle. Drawn, not the "ℹ" character: phones show that one as a bare small i. */
export default function InfoIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="info-i" viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="7" /><path d="M8 7.4v3.8" /><circle cx="8" cy="4.8" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
