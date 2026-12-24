// Ícones do tema Corvo Cinza: desenhos originais, em SVG de 100x100. Conteúdo fixo (nada vem do usuário).

export type ThemeIcon = { id: string; color: string; svg: string };

export const THEME_ICONS: ThemeIcon[] = [
  {
    id: 'corvo',
    color: '#d11f2f',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#d11f2f" stroke-width="4"/><path d="M50 90 L27 72 L38 61 L18 63 L31 51 L14 46 L30 39 L38 25 L55 18 L68 28 L73 35 L65 38 L68 42 L60 57 L63 72 Z" fill="#8d929c"/><path d="M73 35 L91 47 L68 42 L65 38 Z" fill="#d11f2f"/><path d="M66 45 L82 48 L64 54 Z" fill="#8d929c"/><path d="M48 32 L61 34 L52 39 Z" fill="#d11f2f"/><path d="M31 51 L48 47 M38 61 L52 54 M43 73 L55 63" fill="none" stroke="#101114" stroke-width="3" stroke-linejoin="miter"/>`,
  },
  {
    id: 'falcao',
    color: '#3b9cf0',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#3b9cf0" stroke-width="4"/><path d="M50 13 L59 19 L55 52 H45 L41 19 Z" fill="#8d929c"/><path d="M50 12 V44" fill="none" stroke="#101114" stroke-width="3" stroke-linejoin="miter"/><path d="M43 62 L23 55 L12 26 L25 38 L25 21 L35 37 L36 25 L43 44 Z" fill="#8d929c"/><path d="M25 38 L36 53 M35 37 L41 50" fill="none" stroke="#101114" stroke-width="2.5" stroke-linejoin="miter"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M43 62 L23 55 L12 26 L25 38 L25 21 L35 37 L36 25 L43 44 Z" fill="#8d929c"/><path d="M25 38 L36 53 M35 37 L41 50" fill="none" stroke="#101114" stroke-width="2.5" stroke-linejoin="miter"/></g><path d="M50 80 L39 69 L43 56 H57 L61 69 Z" fill="#8d929c"/><path d="M44 76 L50 73 L56 76 L50 90 Z" fill="#3b9cf0"/><path d="M42 66 L48 70 L43 71 Z" fill="#3b9cf0"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M42 66 L48 70 L43 71 Z" fill="#3b9cf0"/></g>`,
  },
  {
    id: 'caes',
    color: '#ec4a93',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#ec4a93" stroke-width="4"/><path d="M35 66 L27 65 L11 57 L12 50 L21 44 L20 25 L31 37 L35 41 Z" fill="#8d929c"/><path d="M21 48 L30 46 L26 52 Z" fill="#ec4a93"/><path d="M12 56 L25 56" fill="none" stroke="#101114" stroke-width="2" stroke-linejoin="miter"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M35 66 L27 65 L11 57 L12 50 L21 44 L20 25 L31 37 L35 41 Z" fill="#8d929c"/><path d="M21 48 L30 46 L26 52 Z" fill="#ec4a93"/><path d="M12 56 L25 56" fill="none" stroke="#101114" stroke-width="2" stroke-linejoin="miter"/></g><path d="M50 87 L42 76 L34 61 L34 31 L45 43 H55 L66 31 V61 L58 76 Z" fill="#8d929c"/><path d="M50 87 L42 76 L34 61 V29 M50 87 L58 76 L66 61 V29" fill="none" stroke="#101114" stroke-width="3" stroke-linejoin="miter"/><path d="M38 55 L47 60 L41 63 Z" fill="#ec4a93"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M38 55 L47 60 L41 63 Z" fill="#ec4a93"/></g><path d="M45 74 H55 L50 80 Z" fill="#101114"/>`,
  },
  {
    id: 'garca',
    color: '#9a62f5',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#9a62f5" stroke-width="4"/><path d="M55 64 L43 54 L51 42 L49 29 L41 23 L35 28" fill="none" stroke="#8d929c" stroke-width="7" stroke-linejoin="miter"/><path d="M37 23 L12 37 L38 33 Z" fill="#9a62f5"/><path d="M41 19 L62 14 L48 27 Z" fill="#8d929c"/><path d="M46 58 L58 45 L71 27 L89 22 L83 35 L87 38 L78 48 L80 52 L68 62 L58 72 L48 68 Z" fill="#8d929c"/><path d="M60 56 L83 35 M61 62 L78 48" fill="none" stroke="#101114" stroke-width="2.5" stroke-linejoin="miter"/><path d="M71 27 L89 22 L83 35 Z" fill="#9a62f5"/><path d="M55 70 L52 88 M62 67 L57 82" fill="none" stroke="#8d929c" stroke-width="3" stroke-linejoin="miter"/>`,
  },
  {
    id: 'carneiro',
    color: '#25b8a6',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#25b8a6" stroke-width="4"/><path d="M46 34 L34 20 L19 25 L12 41 L17 57 L29 60 L34 49 L26 43" fill="none" stroke="#8d929c" stroke-width="9" stroke-linejoin="miter"/><path d="M34 13 L33 26 M13 22 L24 30 M7 42 L18 42 M12 62 L21 52" fill="none" stroke="#101114" stroke-width="2.5" stroke-linejoin="miter"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M46 34 L34 20 L19 25 L12 41 L17 57 L29 60 L34 49 L26 43" fill="none" stroke="#8d929c" stroke-width="9" stroke-linejoin="miter"/><path d="M34 13 L33 26 M13 22 L24 30 M7 42 L18 42 M12 62 L21 52" fill="none" stroke="#101114" stroke-width="2.5" stroke-linejoin="miter"/></g><path d="M50 86 L41 77 L37 55 L41 36 H59 L63 55 L59 77 Z" fill="#8d929c"/><path d="M40 51 L48 57 L41 58 Z" fill="#25b8a6"/><g transform="matrix(-1 0 0 1 100 0)"><path d="M40 51 L48 57 L41 58 Z" fill="#25b8a6"/></g><path d="M50 36 L56 28 L50 18 L44 28 Z" fill="#25b8a6"/><path d="M44 74 H56 L50 81 Z" fill="#25b8a6"/><path d="M50 60 V74" fill="none" stroke="#101114" stroke-width="2" stroke-linejoin="miter"/>`,
  },
  {
    id: 'canario',
    color: '#f0a92b',
    svg: `<path d="M24 5 H76 L95 24 V62 L50 96 L5 62 V24 Z" fill="#101114" stroke="#f0a92b" stroke-width="4"/><circle cx="48" cy="46" r="35" fill="none" stroke="#f0a92b" stroke-width="3.5"/><circle cx="48" cy="46" r="28" fill="none" stroke="#f0a92b" stroke-width="3.5"/><path d="M55 21 L69 23 L75 32 L71 49 L57 63 L39 66 L25 65 L32 54 L41 39 Z" fill="#8d929c" stroke="#101114" stroke-width="4" stroke-linejoin="bevel"/><path d="M72 24 L87 16 L76 30 Z" fill="#f0a92b"/><path d="M75 32 L87 32 L73 37 Z" fill="#8d929c"/><path d="M62 27 L68 29 L63 32 Z" fill="#101114"/><path d="M60 42 L49 58 L27 63 M52 42 L43 54" fill="none" stroke="#101114" stroke-width="3" stroke-linejoin="miter"/><path d="M48 65 L50 75 M57 61 L58 73" fill="none" stroke="#8d929c" stroke-width="3" stroke-linejoin="miter"/><path d="M28 78 L50 75 L76 71" fill="none" stroke="#8d929c" stroke-width="5" stroke-linejoin="miter"/>`,
  },
];
