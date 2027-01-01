import { t } from '@shared/i18n'
import type { CronSort, CronSortKey } from '../state/cron'
import { Select } from './Select'

/** The sort selector and direction switch for Tasks > Scheduled. */
export function ScheduledJobsSortControl({ sort, onChange }: { sort: CronSort; onChange: (sort: CronSort) => void }) {
  return (
    <div className="scheduled-jobs-sort-controls">
      <Select
        segments
        value={sort.key}
        onChange={key => onChange({ ...sort, key: key as CronSortKey })}
        aria-label={t('Sort')}
        className="scheduled-jobs-sort"
      >
        <option value="name">{t('Name')}</option>
        <option value="schedule">{t('Schedule')}</option>
        <option value="nextRun">{t('Next run')}</option>
      </Select>
      <button
        className="round scheduled-jobs-sort-direction"
        aria-label={t('Sort direction')}
        title={t('Sort direction')}
        onClick={() => onChange({ ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' })}
      >
        {sort.direction === 'asc' ? '↑' : '↓'}
      </button>
    </div>
  )
}
