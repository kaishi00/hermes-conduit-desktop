/**
 * The app waiting on something the person did (sending, switching a model,
 * fetching): the one spinner, in the color of the text around it. A bot
 * doing something is an Orb instead. "Ring with background" from SVG
 * Spinners (https://github.com/n3r4zzurr0/svg-spinners, MIT, Utkarsh Verma),
 * turned by CSS so Reduce Motion stops it (styles/app.css .spinner).
 */
export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      className={className ? `spinner ${className}` : 'spinner'}
      viewBox="0 0 24 24"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d="M12,1A11,11,0,1,0,23,12,11,11,0,0,0,12,1Zm0,19a8,8,0,1,1,8-8A8,8,0,0,1,12,20Z" opacity=".25" />
      <path
        className="spinner-arc"
        d="M10.14,1.16a11,11,0,0,0-9,8.92A1.59,1.59,0,0,0,2.46,12,1.52,1.52,0,0,0,4.11,10.7a8,8,0,0,1,6.66-6.61A1.42,1.42,0,0,0,12,2.69h0A1.57,1.57,0,0,0,10.14,1.16Z"
      />
    </svg>
  )
}
