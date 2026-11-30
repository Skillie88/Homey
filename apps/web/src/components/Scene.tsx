import type { Picture } from '@/sites/types';

type Scene = Extract<Picture, { kind: 'scene' }>['scene'];

const SKY: Record<Scene, [string, string]> = {
  coast: ['#fdba74', '#0f766e'],
  garden: ['#d9f99d', '#4d7c0f'],
  sea: ['#bae6fd', '#0369a1'],
  family: ['#fde68a', '#b45309'],
  budget: ['#e9d5ff', '#6d28d9'],
};

/** A palm: trunk and five leaves, drawn around its foot at (x, y). */
function Palm({ x, y, h, color }: { x: number; y: number; h: number; color: string }) {
  const top = y - h;
  return (
    <g fill="none" stroke={color} strokeLinecap="round">
      <path d={`M${x} ${y} Q${x + h * 0.12} ${y - h * 0.5} ${x + h * 0.06} ${top}`} strokeWidth={h * 0.06} />
      {[-70, -30, 0, 30, 70].map((a) => (
        <path key={a} d={`M${x + h * 0.06} ${top} q${Math.sin((a * Math.PI) / 180) * h * 0.28} ${-h * 0.2} ${Math.sin((a * Math.PI) / 180) * h * 0.5} ${h * 0.02 + Math.abs(a) * 0.002 * h}`} strokeWidth={h * 0.05} />
      ))}
    </g>
  );
}

/**
 * Drawn stand-ins for photos on the example page. A real guesthouse shows its own photos; these
 * only show where the pictures go and what the format looks like with them.
 */
export function SceneArt({ scene, title }: { scene: Scene; title: string }) {
  const [from, to] = SKY[scene];
  const id = `sky-${scene}`;
  return (
    <svg viewBox="0 0 400 260" role="img" aria-label={title} preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <rect width="400" height="260" fill={`url(#${id})`} />
      {scene === 'coast' || scene === 'sea' ? (
        <>
          <circle cx={scene === 'coast' ? 290 : 96} cy={scene === 'coast' ? 118 : 70} r={scene === 'coast' ? 46 : 30} fill="#fff7ed" opacity="0.9" />
          <path d="M0 170 Q100 150 200 168 T400 160 V260 H0Z" fill="#0e7490" opacity="0.75" />
          <path d="M0 196 Q120 178 230 198 T400 190 V260 H0Z" fill="#155e75" opacity="0.8" />
          <path d="M0 226 Q140 206 400 232 V260 H0Z" fill="#fde68a" />
          <Palm x={70} y={236} h={150} color="#134e4a" />
          <Palm x={128} y={242} h={104} color="#115e59" />
        </>
      ) : (
        <>
          {/* A room: floor, window, bed. */}
          <rect y="176" width="400" height="84" fill="#00000022" />
          <rect x="250" y="40" width="104" height="92" rx="8" fill="#ffffffcc" />
          <path d="M302 40v92M250 86h104" stroke={to} strokeWidth="4" />
          <rect x="52" y="150" width={scene === 'family' ? 150 : 190} height="54" rx="10" fill="#ffffff" />
          <rect x="52" y="120" width="20" height="84" rx="8" fill="#ffffffdd" />
          <rect x="82" y="134" width="58" height="24" rx="10" fill={from} />
          {scene === 'family' ? (
            <>
              <rect x="222" y="158" width="130" height="46" rx="10" fill="#ffffff" />
              <rect x="232" y="146" width="46" height="20" rx="9" fill={from} />
            </>
          ) : null}
          {scene === 'garden' ? <Palm x={356} y={236} h={120} color="#365314" /> : null}
        </>
      )}
    </svg>
  );
}

/** A photo or its drawn stand-in. Photos load lazily, except the big one at the top (`eager`), which the guest sees first. One that cannot be loaded is hidden (PhotoFallback). */
export function SitePicture({ picture, eager }: { picture: Picture; eager?: boolean }) {
  if (picture.kind === 'photo') {
    return (
      <img
        data-photo=""
        src={picture.src}
        alt={picture.alt}
        width={picture.width}
        height={picture.height}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
        decoding="async"
      />
    );
  }
  return <SceneArt scene={picture.scene} title={picture.alt} />;
}
