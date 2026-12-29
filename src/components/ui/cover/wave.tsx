export default function WaveSvg() {
  /*
   * Apple / Linear inspired subtle architectural horizon arc:
   * A single clean, wide gentle curve seamlessly lifting the page surface from the hero,
   * crowned by one whisper-thin 1px centered prismatic hairline + a slow 120Hz traveling light beam.
   */
  const arcPath = 'M0,56 Q720,4 1440,56';

  return (
    <div className="wave-wrap horizon-arc" aria-hidden="true">
      <svg
        className="wave"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 1440 64"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="horizon-hairline" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
            <stop offset="22%" stopColor="#38bdf8" stopOpacity="0.45" />
            <stop offset="44%" stopColor="#818cf8" stopOpacity="0.85" />
            <stop offset="62%" stopColor="#f472b6" stopOpacity="0.8" />
            <stop offset="80%" stopColor="#fbbf24" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="horizon-beam-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="100%" stopColor="#f472b6" stopOpacity="0.95" />
          </linearGradient>
          <radialGradient id="horizon-aura" cx="50%" cy="18%" r="48%">
            <stop offset="0%" stopColor="var(--horizon-glow-color)" stopOpacity="var(--horizon-glow-opacity)" />
            <stop offset="65%" stopColor="var(--horizon-glow-color)" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Ultra-soft centered atmospheric light resting above the horizon */}
        <rect x="0" y="0" width="1440" height="64" fill="url(#horizon-aura)" />
        {/* Seamless page-surface rise */}
        <path d={`${arcPath} L1440,64 L0,64 Z`} fill="var(--gradient-bg-start)" />
        {/* Single crisp 1px prismatic horizon hairline */}
        <path d={arcPath} fill="none" stroke="url(#horizon-hairline)" className="horizon-line" />
        {/* Whisper-light traveling photon gliding slowly along the horizon */}
        <path d={arcPath} fill="none" stroke="url(#horizon-beam-grad)" className="horizon-beam" />
      </svg>
    </div>
  );
}
