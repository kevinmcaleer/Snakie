/** Line icons for the course builder (#1421), drawn on a 16-unit grid. */
type P = { size?: number }
const S = ({ size = 16, w = 1.8, children }: { size?: number; w?: number; children: React.ReactNode }): JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {children}
  </svg>
)
export const IGrip = (): JSX.Element => (
  <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
    <g fill="currentColor">
      {[2, 7, 12].map((y) => [<circle key={`a${y}`} cx="2" cy={y} r="1.3" />, <circle key={`b${y}`} cx="8" cy={y} r="1.3" />])}
    </g>
  </svg>
)
export const IEye = ({ size }: P): JSX.Element => (<S size={size}><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></S>)
export const IEyeOff = ({ size }: P): JSX.Element => (<S size={size}><path d="M2 2l12 12M6.5 4C7 3.7 7.5 3.5 8 3.5c4 0 6.5 4.5 6.5 4.5s-.7 1.3-2 2.5M4 5.3C2.4 6.5 1.5 8 1.5 8S4 12.5 8 12.5c1 0 1.9-.3 2.7-.7" /></S>)
export const IPlus = ({ size = 14 }: P): JSX.Element => (<S size={size} w={2}><path d="M8 3v10M3 8h10" /></S>)
export const ISend = ({ size = 15 }: P): JSX.Element => (<S size={size}><path d="M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z" /></S>)
export const IGear = ({ size }: P): JSX.Element => (<S size={size}><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></S>)
export const IMore = (): JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></g></svg>
)
export const ICode = ({ size = 13 }: P): JSX.Element => (<S size={size}><path d="M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.5 4" /></S>)
export const IQuiz = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.6}><circle cx="8" cy="8" r="6.5" /><path d="M6.2 6.2a1.9 1.9 0 113 1.5c-.7.4-1.2.8-1.2 1.6" /><circle cx="8" cy="11.6" r=".5" fill="currentColor" /></S>)
export const IHat = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.6}><path d="M1 6l7-3.5L15 6 8 9.5z" /><path d="M4 7.5V11c1.2 1.2 2.6 1.8 4 1.8s2.8-.6 4-1.8V7.5M15 6v4" /></S>)
export const IFlag = ({ size = 13 }: P): JSX.Element => (<S size={size}><path d="M3 14V2.5M3 3h8.5l-2 3 2 3H3" /></S>)
export const ITick = ({ size = 12 }: P): JSX.Element => (<S size={size} w={2.4}><path d="M3 8.5l3.2 3L13 4.5" /></S>)
export const IClose = ({ size = 14 }: P): JSX.Element => (<S size={size} w={2}><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></S>)
export const IBack = ({ size = 16 }: P): JSX.Element => (<S size={size} w={2}><path d="M10 3L5 8l5 5" /></S>)
export const IDown = ({ size = 12 }: P): JSX.Element => (<S size={size} w={2}><path d="M4 6l4 4 4-4" /></S>)
export const IList = ({ size }: P): JSX.Element => (<S size={size}><path d="M6 4h8M6 8h8M6 12h8" /><circle cx="2.6" cy="4" r=".6" fill="currentColor" /><circle cx="2.6" cy="8" r=".6" fill="currentColor" /><circle cx="2.6" cy="12" r=".6" fill="currentColor" /></S>)
export const ILink = ({ size }: P): JSX.Element => (<S size={size}><path d="M7 9a3 3 0 004.2 0l2.3-2.3a3 3 0 00-4.2-4.2L8.5 3.3M9 7a3 3 0 00-4.2 0L2.5 9.3a3 3 0 004.2 4.2l.8-.8" /></S>)
export const IStep = ({ size }: P): JSX.Element => (<S size={size}><path d="M2 8h3M11 8h3" /><rect x="6" y="5.5" width="4" height="5" rx="1" /></S>)
export const IText = ({ size }: P): JSX.Element => (<S size={size}><path d="M3 3.5h10M8 3.5v9" /></S>)
export const IStar = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.5}><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" /></S>)
export const IFile = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.5}><path d="M4 1.5h5l3 3v10H4z" /><path d="M9 1.5v3h3" /></S>)
export const IFolder = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.5}><path d="M1.5 4.5v8h13v-7H8L6.5 3.5h-5z" /></S>)
export const ILock = ({ size = 13 }: P): JSX.Element => (<S size={size} w={1.6}><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5 7V5a3 3 0 016 0v2" /></S>)
export const ICopy = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.6}><rect x="5" y="5" width="9" height="9" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5" /></S>)
export const IProjector = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.6}><rect x="1.5" y="2.5" width="13" height="8.5" rx="1" /><path d="M8 11v3M5 14h6" /></S>)
export const IDownload = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.7}><path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11" /></S>)
export const IZip = ({ size = 14 }: P): JSX.Element => (<S size={size} w={1.4}><path d="M4 1.5h5l3 3v10H4z" /><path d="M7 3h1M7 5h1M7 7h1M6.5 9h2v2h-2z" /></S>)
export const IPencil = ({ size = 13 }: P): JSX.Element => (<S size={size} w={1.6}><path d="M11 2.5l2.5 2.5L5.5 13H3v-2.5z" /></S>)
export const ITrash = ({ size = 13 }: P): JSX.Element => (<S size={size} w={1.5}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" /></S>)
export const IUp = ({ size = 12 }: P): JSX.Element => (<S size={size} w={2}><path d="M4 10l4-4 4 4" /></S>)
export const IKr = (): JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="4" fill="var(--green)" /><path d="M5 4.5v7M5 8l4-3.5M6.5 7l3 4.5" stroke="var(--fl-on-primary,#fff)" strokeWidth="1.8" fill="none" strokeLinecap="round" /></svg>
)
export const IGithub = (): JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 .2a8 8 0 00-2.5 15.6c.4 0 .5-.2.5-.4v-1.5c-2.2.5-2.7-1-2.7-1-.4-.9-.9-1.2-.9-1.2-.7-.5.1-.5.1-.5.8.1 1.2.8 1.2.8.7 1.3 1.9.9 2.3.7.1-.5.3-.9.5-1.1-1.8-.2-3.6-.9-3.6-4 0-.9.3-1.6.8-2.1-.1-.2-.4-1 .1-2.1 0 0 .7-.2 2.2.8a7.6 7.6 0 014 0c1.5-1 2.2-.8 2.2-.8.4 1.1.2 1.9.1 2.1.5.6.8 1.3.8 2.1 0 3.1-1.9 3.7-3.6 3.9.3.3.6.8.6 1.5v2.2c0 .2.1.5.6.4A8 8 0 008 .2z" /></svg>
)
