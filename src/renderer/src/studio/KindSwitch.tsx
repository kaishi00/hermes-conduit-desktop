/** Change (do this), Keep (pin it; agents preserve it), Just looking (park it; nothing is sent). */
import type { ChangeKind } from '@shared/studio'
import { t } from '@shared/i18n'

export const kindWord = (k: ChangeKind): string => (k === 'change' ? t('Change@@studio') : k === 'keep' ? t('Keep') : t('Just looking'))

export function KindSwitch({ kind, onKind }: { kind: ChangeKind; onKind: (k: ChangeKind) => void }) {
  return (
    <div className="kind">
      {(['change', 'keep', 'look'] as const).map(k => (
        <button key={k} className={`k-${k}${kind === k ? ' on' : ''}`} onClick={() => onKind(k)}>
          {kindWord(k)}
        </button>
      ))}
    </div>
  )
}
