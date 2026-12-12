import { Menu } from '@base-ui/react/menu'
import { Check, Circle, Frame, Image, ListFilter, Search, Square, Type, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react'
import s from './layers.module.css'
import { useLayerSearch } from './search.ts'
import { SEARCH_TYPES, type SearchType } from './tree.ts'

/**
 * The layer search bar (research 20 §4.3): Penpot's layers search (field, × clear, type filter
 * menu, filter chips) with Excalidraw SearchMenu's keys and "n / N" count. Matching and the tree
 * live in tree.ts `searchTree`; the panel renders the rows.
 */

const TYPE_LABEL: Record<SearchType, string> = {
  frame: 'Frames',
  rect: 'Rectangles',
  ellipse: 'Ellipses',
  text: 'Text',
  image: 'Images',
}
const TYPE_ICON: Record<SearchType, ReactNode> = {
  frame: <Frame size={14} aria-hidden />,
  rect: <Square size={14} aria-hidden />,
  ellipse: <Circle size={14} aria-hidden />,
  text: <Type size={14} aria-hidden />,
  image: <Image size={14} aria-hidden />,
}

export interface LayerSearchBarProps {
  /** Matches in display order. */
  matches: readonly string[]
  /** Select the match at `index` (wrapped) and show it. */
  onGo: (index: number) => void
  /** Leave the field for the tree (Escape on an empty field, Tab). */
  onLeave: () => void
}

export function LayerSearchBar({ matches, onGo, onLeave }: LayerSearchBarProps) {
  const { query, types, current, focusTick, setQuery, toggleType, close } = useLayerSearch()
  const input = useRef<HTMLInputElement>(null)
  const countId = useId()
  const active = query.trim() !== '' || types.size > 0

  // Ctrl+F (also while already open): focus the field and select its text (Excalidraw).
  useEffect(() => {
    if (focusTick === 0) return
    input.current?.focus()
    input.current?.select()
  }, [focusTick])

  const step = (dir: 1 | -1) => {
    if (matches.length === 0) return
    onGo((current + dir + matches.length) % matches.length)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      step(1)
    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault()
      step(-1)
    } else if (e.key === 'Escape') {
      // Penpot: the first Escape clears, the second closes.
      e.preventDefault()
      e.stopPropagation()
      if (active) setQuery('')
      else {
        close()
        onLeave()
      }
    }
  }

  return (
    <div className={s.search}>
      <div className={s.searchField}>
        <Search size={14} aria-hidden className={s.searchIcon} />
        <input
          ref={input}
          className={s.searchInput}
          type="search"
          placeholder="Search layers"
          aria-label="Search layers"
          aria-describedby={countId}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <span id={countId} className={s.searchCount} aria-live="polite">
          {active ? (matches.length ? `${current + 1} / ${matches.length}` : 'No results') : ''}
        </span>
        {query ? (
          <button
            type="button"
            className={s.searchButton}
            aria-label="Clear search"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
          >
            <X size={14} aria-hidden />
          </button>
        ) : null}
        <Menu.Root modal={false}>
          <Menu.Trigger
            className={s.searchButton}
            aria-label="Filter by type"
            data-active={types.size > 0 || undefined}
          >
            <ListFilter size={14} aria-hidden />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className={s.menuPositioner} align="end" sideOffset={4}>
              <Menu.Popup className={s.menu}>
                {SEARCH_TYPES.map((type) => (
                  <Menu.CheckboxItem
                    key={type}
                    className={s.menuItem}
                    checked={types.has(type)}
                    onCheckedChange={() => toggleType(type)}
                    closeOnClick={false}
                  >
                    <span className={s.menuIcon}>{TYPE_ICON[type]}</span>
                    <span className={s.menuText}>{TYPE_LABEL[type]}</span>
                    <Menu.CheckboxItemIndicator className={s.menuCheck}>
                      <Check size={14} aria-hidden />
                    </Menu.CheckboxItemIndicator>
                  </Menu.CheckboxItem>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      {types.size > 0 ? (
        <ul className={s.chips} aria-label="Type filters">
          {SEARCH_TYPES.filter((t) => types.has(t)).map((type) => (
            <li key={type}>
              <button
                type="button"
                className={s.chip}
                aria-label={`Remove filter: ${TYPE_LABEL[type]}`}
                onClick={() => toggleType(type)}
              >
                {TYPE_ICON[type]}
                {TYPE_LABEL[type]}
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** A layer name with the matched part in weight 600 (Excalidraw SearchMenu: <b> around it). */
export function Highlighted({ name, match }: { name: string; match: readonly [number, number] }) {
  return (
    <>
      {name.slice(0, match[0])}
      <b className={s.hit}>{name.slice(match[0], match[1])}</b>
      {name.slice(match[1])}
    </>
  )
}
