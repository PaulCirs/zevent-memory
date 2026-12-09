/** Visuel provisoire du booster : un sachet vert (le vrai arrivera plus tard).
 *
 * Purement décoratif (aria-hidden) : la page dit toujours à côté de quoi il s'agit.
 * `className` règle la taille et la place (w-40, sm:self-start…), propres à chaque page.
 */
export default function VisuelBooster({
  className = '',
}: {
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      className={`flex aspect-3/4 shrink-0 flex-col justify-between rounded-2xl border border-clair/40 bg-accent p-4 text-sur-accent shadow-lg shadow-emeraude/20 select-none ${className}`}
    >
      <span className="text-xs font-semibold tracking-widest uppercase">
        Booster
      </span>
      <span className="text-xl leading-tight font-bold">
        ZEvent
        <br />
        Memory
      </span>
    </div>
  )
}
