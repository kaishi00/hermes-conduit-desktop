import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { Select } from './Select'
import { applyChatWidth, chatWidthFromStorage, readChatWidth, type ChatWidth } from '../state/chatWidth'

/**
 * Settings › Chat › Chat width: how much of a wide window the chat takes, its cards,
 * docks and composer with it (state/chatWidth.ts). Kept on this computer.
 */
export function ChatWidthSetting() {
  const [width, setWidth] = useState(readChatWidth)
  // A chat in its own window changed it: the control follows, as Chat text size's slider does.
  useEffect(() => {
    const follow = (event: StorageEvent) => {
      const next = chatWidthFromStorage(event)
      if (next !== null) setWidth(next)
    }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [])
  return (
    <>
      <dt data-setting="chat.width">{t('Chat width')}</dt>
      <dd>
        <Select
          segments
          value={width}
          onChange={picked => {
            applyChatWidth(picked as ChatWidth)
            setWidth(picked as ChatWidth)
          }}
          aria-label={t('Chat width')}
        >
          <option value="auto">{t('Auto')}</option>
          <option value="comfortable">{t('Comfortable')}</option>
          <option value="wide">{t('Wide')}</option>
          <option value="full">{t('Full width')}</option>
        </Select>
        <p className="meta">{t('How much of a wide window the chat uses. Auto widens the chat as the window grows; Comfortable keeps lines easiest to read.')}</p>
      </dd>
    </>
  )
}
