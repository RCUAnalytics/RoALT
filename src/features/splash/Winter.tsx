import { useId, type CSSProperties } from "react";
import "./winter.css";

const SNOW_CAP =
  "M7.9 8.1C7.5 7.2 8.2 6.6 9 6.9C9.4 6.3 10.5 6.3 10.9 6.9C11.4 6.4 12.5 6.4 12.9 7C13.5 6.6 14.6 6.8 14.9 7.5C15.4 7.6 15.6 8 15.4 8.3C14.8 8.1 14.2 8.2 13.9 8.5C13.7 9.1 13.1 9.1 13 8.5C12.2 8.2 10.4 8.3 9.4 8.4C8.9 8.5 8.2 8.5 7.9 8.1Z";

const ARMS = [
  {
    stem: "M392 382L441.7 196.5",
    twig: "M389.5 231.5L420.5 275.7L469.4 252.9",
    nub: "M417.3 208.6L432.9 229.4L456.8 219.2",
    shine: "M415.8 293.1L439.1 206.2",
  },
  {
    stem: "M392 382L577.5 332.3",
    twig: "M521.1 304.6L498.3 353.5L542.5 384.5",
    nub: "M554.8 317.2L544.6 341.1L565.4 356.7",
    shine: "M480.9 358.2L567.8 334.9",
  },
  {
    stem: "M392 382L527.8 517.8",
    twig: "M523.6 455.1L469.8 459.8L465.1 513.6",
    nub: "M529.5 490.5L503.7 493.7L500.5 519.5",
    shine: "M457.1 447.1L520.7 510.7",
  },
  {
    stem: "M392 382L342.3 567.5",
    twig: "M394.5 532.5L363.5 488.3L314.6 511.1",
    nub: "M366.7 555.4L351.1 534.6L327.2 544.8",
    shine: "M368.2 470.9L344.9 557.8",
  },
  {
    stem: "M392 382L206.5 431.7",
    twig: "M262.9 459.4L285.7 410.5L241.5 379.5",
    nub: "M229.2 446.8L239.4 422.9L218.6 407.3",
    shine: "M303.1 405.8L216.2 429.1",
  },
  {
    stem: "M392 382L256.2 246.2",
    twig: "M260.4 308.9L314.2 304.2L318.9 250.4",
    nub: "M254.5 273.5L280.3 270.3L283.5 244.5",
    shine: "M326.9 316.9L263.3 253.3",
  },
];

const HUB_HOLE = "M398.5 357.9L416.1 375.5L409.7 399.7L385.5 406.1L367.9 388.5L374.3 364.3Z";
const STAR_WARM = "M704 176Q709.4 204.6 738 210Q709.4 215.4 704 244Q698.6 215.4 670 210Q698.6 204.6 704 176Z";
const STAR_ICE = "M200 696Q203.8 716.2 224 720Q203.8 723.8 200 744Q196.2 723.8 176 720Q196.2 716.2 200 696Z";

const SNOWFALL = [
  { x: 4, s: 3, d: 5.2, delay: -1.1, sway: 10, o: 0.5 },
  { x: 11, s: 2, d: 6.8, delay: -4.2, sway: -8, o: 0.35 },
  { x: 18, s: 4, d: 4.6, delay: -2.6, sway: 12, o: 0.55 },
  { x: 25, s: 2, d: 7.4, delay: -0.4, sway: -6, o: 0.3 },
  { x: 31, s: 3, d: 5.8, delay: -3.3, sway: 9, o: 0.45 },
  { x: 38, s: 5, d: 4.2, delay: -1.9, sway: -14, o: 0.4 },
  { x: 45, s: 2, d: 6.2, delay: -5.1, sway: 7, o: 0.35 },
  { x: 52, s: 3, d: 5.4, delay: -0.9, sway: -10, o: 0.5 },
  { x: 58, s: 2, d: 7.1, delay: -2.2, sway: 8, o: 0.3 },
  { x: 64, s: 4, d: 4.9, delay: -3.8, sway: -12, o: 0.5 },
  { x: 71, s: 3, d: 6.1, delay: -1.5, sway: 10, o: 0.4 },
  { x: 77, s: 2, d: 6.9, delay: -4.6, sway: -7, o: 0.3 },
  { x: 83, s: 5, d: 4.4, delay: -0.2, sway: 13, o: 0.4 },
  { x: 89, s: 3, d: 5.6, delay: -2.9, sway: -9, o: 0.45 },
  { x: 95, s: 2, d: 6.5, delay: -1.2, sway: 6, o: 0.35 },
  { x: 49, s: 2, d: 7.8, delay: -6.0, sway: -5, o: 0.25 },
];

export function SnowCap() {
  return (
    <svg className="cap" width="120" height="120" viewBox="0 0 18 18" aria-hidden="true">
      <path transform="rotate(15 11.5 11.5)" fill="#fff" d={SNOW_CAP} />
    </svg>
  );
}

export function Flake() {
  const id = useId();
  const ice = `${id}ice`;
  const puff = `${id}puff`;
  const inset = `${id}inset`;
  return (
    <svg className="flake" width="120" height="120" viewBox="127.1 127.1 880 880" aria-hidden="true">
      <defs>
        <linearGradient id={ice} gradientUnits="userSpaceOnUse" x1="192" y1="162" x2="572" y2="602">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.45" stopColor="#E4F5FF" />
          <stop offset="1" stopColor="#9FD6FB" />
        </linearGradient>
        <filter id={puff} x="-30%" y="-30%" width="160%" height="170%">
          <feOffset dx="-4" dy="-16" in="SourceAlpha" result="up" />
          <feGaussianBlur stdDeviation="9" in="up" result="upb" />
          <feComposite in="SourceAlpha" in2="upb" operator="out" result="edge" />
          <feFlood floodColor="#5FA8E0" floodOpacity="0.55" />
          <feComposite in2="edge" operator="in" result="shade" />
          <feComposite in="shade" in2="SourceGraphic" operator="over" />
        </filter>
        <filter id={inset} x="-50%" y="-50%" width="200%" height="200%">
          <feOffset dx="0" dy="10" in="SourceAlpha" result="o" />
          <feGaussianBlur stdDeviation="8" in="o" result="b" />
          <feComposite in="SourceAlpha" in2="b" operator="out" result="ring" />
          <feFlood floodColor="#000" floodOpacity="0.7" />
          <feComposite in2="ring" operator="in" result="shade" />
          <feComposite in="shade" in2="SourceGraphic" operator="over" />
        </filter>
      </defs>
      <path className="star warm" style={{ "--i": 0 } as CSSProperties} fill="#FFE6A8" d={STAR_WARM} />
      <circle className="star warm" style={{ "--i": 1 } as CSSProperties} fill="#FFE6A8" cx="752" cy="282" r="8" />
      <path className="star" style={{ "--i": 2 } as CSSProperties} fill="#FFFFFF" d={STAR_ICE} />
      <circle className="star" style={{ "--i": 3 } as CSSProperties} fill="#FFFFFF" cx="256" cy="774" r="7" />
      <g className="whirl">
        <g filter={`url(#${puff})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {ARMS.map((arm, i) => (
            <g key={i} className="arm" style={{ "--i": i } as CSSProperties}>
              <path className="stem" pathLength={1} stroke="#FFFFFF" strokeWidth="68" d={arm.stem} />
              <path className="twig" pathLength={1} stroke="#FFFFFF" strokeWidth="46" d={arm.twig} />
              <path className="nub" pathLength={1} stroke="#FFFFFF" strokeWidth="34" d={arm.nub} />
              <path className="stem" pathLength={1} stroke={`url(#${ice})`} strokeWidth="52" d={arm.stem} />
              <path className="twig" pathLength={1} stroke={`url(#${ice})`} strokeWidth="30" d={arm.twig} />
              <path className="nub" pathLength={1} stroke={`url(#${ice})`} strokeWidth="18" d={arm.nub} />
            </g>
          ))}
          <g className="heart">
            <circle cx="392" cy="382" r="80" fill="#FFFFFF" />
            <circle cx="392" cy="382" r="72" fill={`url(#${ice})`} />
          </g>
        </g>
        {ARMS.map((arm, i) => (
          <path
            key={i}
            className="shine"
            style={{ "--i": i } as CSSProperties}
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.45"
            strokeWidth="10"
            strokeLinecap="round"
            d={arm.shine}
          />
        ))}
        <path
          className="hub-hole"
          fill="#0A0B0D"
          stroke="#0A0B0D"
          strokeWidth="10"
          strokeLinejoin="round"
          filter={`url(#${inset})`}
          d={HUB_HOLE}
        />
      </g>
    </svg>
  );
}

export function Snowfall() {
  return (
    <div className="snow">
      {SNOWFALL.map((f, n) => (
        <i
          key={n}
          style={
            {
              "--x": `${f.x}%`,
              "--s": `${f.s}px`,
              "--d": `${f.d}s`,
              "--delay": `${f.delay}s`,
              "--sway": `${f.sway}px`,
              "--o": f.o,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
