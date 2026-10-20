'use client'

import { useState } from 'react'
import { Archive, ArchiveRestore, Ban, Bell, BellOff, Bot, Check, Eraser, Pin, PinOff, Star } from 'lucide-react'

import Avatar from '@/components/ui/Avatar'
import NotificationToggle from './NotificationToggle'
import { useDialog, useLongPress } from './useDialog'
import type { ConversationSummary } from '@/lib/chat/types'

function preview(c: ConversationSummary): string {
  if (!c.lastMessage) return 'No messages yet'
  const prefix = c.lastMessage.kind === 'FORGIE' ? 'Forgie: ' : ''
  return prefix + c.lastMessage.content
}

function compactTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const dayOf = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayMs = 86_400_000
  if (dayOf === startToday) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (dayOf === startToday - dayMs) return 'Yesterday'
  if (dayOf > startToday - 7 * dayMs) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' })
}

function SkeletonRow() {
  return (
    <div className="px-3 py-2.5 flex items-center gap-3 animate-pulse">
      <div className="h-9 w-9 rounded-full bg-text-primary/[0.08] shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-3 w-1/2 rounded bg-text-primary/[0.08]" />
        <div className="h-2.5 w-3/4 rounded bg-text-primary/[0.06]" />
      </div>
    </div>
  )
}

type ChatMenu = { conv: ConversationSummary; x: number; y: number } | null
type ChatFlags = { archived?: boolean; pinned?: boolean; muteHours?: number | null; cleared?: boolean }

export default function ConversationList({
  conversations,
  activeId,
  loading,
  error = false,
  onSelect,
  onNewChat,
  onOpenStarred,
  onChatSettings,
  meId,
  onBlockUser,
}: {
  conversations: ConversationSummary[]
  activeId: string | null
  loading: boolean
  error?: boolean
  onSelect: (id: string) => void
  onNewChat: () => void
  onOpenStarred: () => void
  onChatSettings: (conversationId: string, flags: ChatFlags) => void
  meId: string
  onBlockUser: (otherUserId: string, block: boolean) => void
}) {
  const [chatMenu, setChatMenu] = useState<ChatMenu>(null)
  const [showArchived, setShowArchived] = useState(false)

  const sorted = [...conversations].sort((a, b) => {
    if (!!a.isPinned !== !!b.isPinned) return a.isPinned ? -1 : 1
    const at = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0
    const bt = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0
    return bt - at
  })
  const activeChats = sorted.filter((c) => !c.isArchived)
  const archivedChats = sorted.filter((c) => c.isArchived)

  function placeMenu(c: ConversationSummary, cx: number, cy: number) {
    const MW = 170
    const MH = 200
    const x = cx + MW > window.innerWidth ? Math.max(8, window.innerWidth - MW - 8) : cx
    // Below lg the fixed bottom tab bar (3.5rem) covers the last 56px of the screen.
    const bottom = window.innerHeight - (window.innerWidth < 1024 ? 64 : 8)
    const y = cy + MH > bottom ? Math.max(8, bottom - MH) : cy
    setChatMenu({ conv: c, x, y })
  }

  function openMenu(e: React.MouseEvent, c: ConversationSummary) {
    e.preventDefault()
    placeMenu(c, e.clientX, e.clientY)
  }

  // Keyboard: Shift+F10 or the context-menu key opens the same menu.
  function onRowKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, c: ConversationSummary) {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      placeMenu(c, r.left + 24, r.bottom - 8)
    }
  }

  const longPress = useLongPress<ConversationSummary>((c, x, y) => placeMenu(c, x, y))
  const menuRef = useDialog<HTMLDivElement>(() => setChatMenu(null), !!chatMenu)

  const renderRow = (c: ConversationSummary) => {
    const active = c.id === activeId
    const time = compactTime(c.lastMessageAt ?? c.lastMessage?.createdAt ?? null)
    return (
      <button
        key={c.id}
        type="button"
        onClick={() => { if (longPress.firedRef.current) { longPress.firedRef.current = false; return } onSelect(c.id) }}
        onContextMenu={(e) => openMenu(e, c)}
        onKeyDown={(e) => onRowKeyDown(e, c)}
        {...longPress.bind(c)}
        aria-current={active ? 'true' : undefined}
        className={[
          'w-full text-left px-3 py-3 flex items-center gap-3 border-b border-border-subtle transition-colors',
          active ? 'bg-accent/15' : 'hover:bg-text-primary/[0.03]',
        ].join(' ')}
      >
        {c.isForgie ? (
          <div className="h-9 w-9 shrink-0 rounded-full bg-bubble-mine text-bubble-mine-ink flex items-center justify-center" aria-label="Forgie"><Bot className="h-5 w-5" aria-hidden="true" /></div>
        ) : (
          <Avatar name={c.title ?? '?'} avatarUrl={c.avatarUrl} size="sm" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[15px] text-text-primary truncate ${c.unread > 0 || active ? 'font-semibold' : 'font-medium'}`}>
              {c.isPinned && <Pin className="inline h-3.5 w-3.5 mr-1 -mt-0.5 align-middle text-text-secondary" aria-label="Pinned" />}{c.type === 'GROUP' ? '# ' : ''}{c.title}
            </span>
            <span className={`shrink-0 text-[11px] tabular-nums ${c.unread > 0 ? 'text-accent-ink font-semibold' : 'text-text-muted'}`}>
              {time}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-0.5">
            {(() => {
              const d = typeof window !== 'undefined' ? localStorage.getItem(`rf-chat-draft-${c.id}`) || '' : ''
              return d ? (
                <p className="text-[13px] truncate"><span className="font-medium text-accent-ink">Draft: </span><span className="text-text-secondary">{d}</span></p>
              ) : (
                <p className={`text-[13px] truncate ${c.unread > 0 ? 'text-text-primary' : 'text-text-secondary'}`}>{preview(c)}</p>
              )
            })()}
            <span className="flex items-center gap-1 shrink-0">
              {c.muted && <span title="Muted" aria-label="Muted" className="text-text-secondary"><BellOff className="h-3 w-3" aria-hidden="true" /></span>}
              {c.unread > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-accent-ink text-white dark:text-accent-on text-[11px] font-mono tabular-nums flex items-center justify-center">
                  {c.unread}
                </span>
              )}
            </span>
          </div>
        </div>
      </button>
    )
  }

  const menuBtn = 'w-full text-left px-3 py-2 text-sm text-text-primary hover:bg-text-primary/[0.05] flex items-center gap-2'

  return (
    <aside className={`w-full md:w-72 shrink-0 border-r border-border-default bg-surface-raised flex-col ${activeId ? 'hidden md:flex' : 'flex'}`}>
      <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-border-default">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted">Team chat</p>
          <p className="text-[15px] font-semibold leading-tight text-text-primary truncate">Chats</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 max-lg:gap-1">
          <NotificationToggle />
          <button type="button" onClick={onOpenStarred} title="Starred messages" aria-label="Starred messages" className="text-text-secondary hover:text-text-primary max-lg:h-10 max-lg:w-10 max-lg:inline-flex max-lg:items-center max-lg:justify-center">
            <Star className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onNewChat}
            className="h-8 max-lg:h-10 px-3 rounded-full bg-accent-ink text-white dark:text-accent-on font-mono text-xs hover:bg-accent-ink/90 transition-colors"
          >
            ＋ New
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <>{Array.from({ length: 7 }).map((_, i) => <SkeletonRow key={i} />)}</>
        ) : error && conversations.length === 0 ? (
          <p role="alert" className="p-4 font-mono text-xs text-text-secondary">
            Could not load your conversations. Check your connection and reload the page.
          </p>
        ) : conversations.length === 0 ? (
          <p className="p-4 font-mono text-xs text-text-muted">
            No conversations yet. Tap <span className="text-accent-ink">＋ New</span> to start one.
          </p>
        ) : (
          <>
            {activeChats.map(renderRow)}
            {archivedChats.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowArchived((s) => !s)}
                  className="w-full text-left px-3 py-2 text-[11px] font-mono uppercase tracking-wide text-text-secondary border-b border-border-subtle hover:bg-text-primary/[0.03]"
                >
                  <Archive className="inline h-3.5 w-3.5 mr-1 -mt-0.5 align-middle" aria-hidden="true" />Archived ({archivedChats.length}) {showArchived ? '▾' : '▸'}
                </button>
                {showArchived && archivedChats.map(renderRow)}
              </>
            )}
          </>
        )}
      </div>

      {chatMenu && (
        <div className="fixed inset-0 z-40" onClick={() => setChatMenu(null)} onContextMenu={(e) => { e.preventDefault(); setChatMenu(null) }}>
          <div
            ref={menuRef}
            tabIndex={-1}
            className="absolute min-w-[160px] bg-surface-raised border border-border-default rounded-lg shadow-lg py-1 outline-none"
            style={{ top: chatMenu.y, left: chatMenu.x }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className={menuBtn} onClick={() => { onChatSettings(chatMenu.conv.id, { pinned: !chatMenu.conv.isPinned }); setChatMenu(null) }}>
              {chatMenu.conv.isPinned ? <><PinOff className="h-4 w-4 shrink-0" aria-hidden="true" />Unpin chat</> : <><Pin className="h-4 w-4 shrink-0" aria-hidden="true" />Pin chat</>}
            </button>
            <button type="button" className={menuBtn} onClick={() => { onChatSettings(chatMenu.conv.id, { muteHours: chatMenu.conv.muted ? 0 : 87600 }); setChatMenu(null) }}>
              {chatMenu.conv.muted ? <><Bell className="h-4 w-4 shrink-0" aria-hidden="true" />Unmute</> : <><BellOff className="h-4 w-4 shrink-0" aria-hidden="true" />Mute</>}
            </button>
            <button type="button" className={menuBtn} onClick={() => { onChatSettings(chatMenu.conv.id, { archived: !chatMenu.conv.isArchived }); setChatMenu(null) }}>
              {chatMenu.conv.isArchived ? <><ArchiveRestore className="h-4 w-4 shrink-0" aria-hidden="true" />Unarchive</> : <><Archive className="h-4 w-4 shrink-0" aria-hidden="true" />Archive</>}
            </button>
            {chatMenu.conv.type === 'DIRECT' && (() => {
              const other = chatMenu.conv.members.find((mm) => mm.id !== meId)
              if (!other) return null
              return (
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-sm text-status-danger hover:bg-text-primary/[0.05] flex items-center gap-2"
                  onClick={() => { onBlockUser(other.id, !chatMenu.conv.blocked); setChatMenu(null) }}
                >
                  {chatMenu.conv.blocked ? <><Check className="h-4 w-4 shrink-0" aria-hidden="true" />Unblock</> : <><Ban className="h-4 w-4 shrink-0" aria-hidden="true" />Block</>}
                </button>
              )
            })()}
            <button type="button" className="w-full text-left px-3 py-2 text-sm text-status-danger hover:bg-text-primary/[0.05] flex items-center gap-2" onClick={() => { const id = chatMenu.conv.id; setChatMenu(null); if (confirm('Clear all messages in this chat for you?')) onChatSettings(id, { cleared: true }) }}>
              <Eraser className="h-4 w-4 shrink-0" aria-hidden="true" />
              Clear chat
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
