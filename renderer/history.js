const $ = id => document.getElementById(id)
document.body.classList.add(api.platform === 'darwin' ? 'mac' : 'win')

const L = (key, vars) => window.t(settings ? settings.lang : 'en', key, vars)

let history = {}
let settings = null
let selected = todayKey()
let live = null           // the run on the dial right now, if one is going
let liveTick = null

function pad (n) { return String(n).padStart(2, '0') }
function keyOf (d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
function todayKey () { return window.dayKey(Date.now(), settings && settings.timeZone) }

function shiftDay (key, days) {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(y, m - 1, d + days)
  return keyOf(date)
}

function prettyDate (key) {
  const [y, m, d] = key.split('-').map(Number)
  const locale = window.localeOf(settings ? settings.lang : 'en')
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
  }).format(new Date(y, m - 1, d))
}

function clockTime (ts) {
  const locale = window.localeOf(settings ? settings.lang : 'en')
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', timeZone: (settings && settings.timeZone) || undefined
  }).format(new Date(ts))
}

function esc (text) {
  return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

// A single session, drawn as a donut whose arc covers minutes out of 60.
function ringSVG (minutes, color, track) {
  const r = 14
  const circumference = 2 * Math.PI * r
  const dash = Math.min(minutes, 60) / 60 * circumference
  return `<svg viewBox="0 0 36 36">
    <circle cx="18" cy="18" r="${r}" fill="none" stroke="${track}" stroke-width="7"/>
    <circle cx="18" cy="18" r="${r}" fill="none" stroke="${color}" stroke-width="7"
            stroke-dasharray="${dash.toFixed(2)} ${circumference.toFixed(2)}"
            transform="rotate(-90 18 18)"/>
  </svg>`
}

// How much of the run on the dial has already swept past. What is still left
// on the clock is not counted, and none of it is in the totals until it is logged.
function liveElapsedMs () {
  if (!live) return 0
  const full = live.minutes * 60000
  if (live.state === 'running') return Math.max(0, full - Math.max(0, live.endAt - Date.now()))
  if (live.state === 'paused') return Math.max(0, full - live.remainingMs)
  return 0
}

function clock (ms) {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const sec = pad(total % 60)
  return h ? `${h}:${pad(m)}:${sec}` : `${m}:${sec}`
}

function liveRingHTML (color) {
  const ms = liveElapsedMs()
  const key = live.state === 'paused' ? 'live.paused' : 'live'
  return `<div class="ring live${live.state === 'paused' ? ' paused' : ''}"
               title="${L(key, { t: clock(ms) })}">
      ${ringSVG(ms / 60000, color, 'rgba(128,128,128,.18)')}
      <span class="mins">${clock(ms)}</span>
    </div>`
}

function render () {
  if (!settings) return
  const scheme = window.findScheme(settings.schemeId, settings.customSchemes)
  document.documentElement.style.setProperty('--accent', scheme.sector)

  const sessions = history[selected] || []
  const total = sessions.reduce((sum, s) => sum + s.m, 0)

  window.applyDom(document, settings.lang)
  document.title = L('win.history')
  $('date').textContent = prettyDate(selected)
  $('next').disabled = selected >= todayKey()
  $('today').disabled = selected === todayKey()
  const key = sessions.length === 1 && window.t(settings.lang, 'summary.one') !== 'summary.one'
    ? 'summary.one' : 'summary'
  $('summary').innerHTML = sessions.length
    ? L(key, { n: `<b>${sessions.length}</b>`, m: `<b>${total}</b>` })
    : '\u3000'

  const showLive = !!live && selected === todayKey()
  $('live').hidden = !showLive
  if (showLive) {
    $('live').textContent = L(live.state === 'paused' ? 'live.paused' : 'live', { t: clock(liveElapsedMs()) })
  }

  $('empty').hidden = sessions.length > 0 || showLive
  $('rings').innerHTML = sessions.map(s => {
    const note = s.p ? `　${L('partial')}` : ''
    const tasks = (s.n || []).map(task => '\n' + esc(task)).join('')
    return `<div class="ring${s.p ? ' partial' : ''}" data-t="${s.t}" title="${clockTime(s.t)}　${L('unit.min', { m: s.m })}${note}${tasks}">
      ${ringSVG(s.m, scheme.sector, 'rgba(128,128,128,.18)')}
      <span class="mins">${s.m}</span>
    </div>`
  }).join('') + (showLive ? liveRingHTML(scheme.sector) : '')

  renderHeat(scheme.sector)
}

function renderHeat (color) {
  const today = todayKey()
  const days = []
  for (let i = 29; i >= 0; i--) days.push(shiftDay(today, -i))
  const totals = days.map(k => (history[k] || []).reduce((sum, s) => sum + s.m, 0))
  const peak = Math.max(60, ...totals)

  $('heat').innerHTML = days.map((k, i) => {
    const mins = totals[i]
    const strength = mins ? 0.18 + 0.82 * Math.min(1, mins / peak) : 0
    const bg = mins ? `background:color-mix(in srgb, ${color} ${Math.round(strength * 100)}%, transparent)` : ''
    const classes = ['cell', k === today ? 'today' : '', k === selected ? 'sel' : ''].join(' ')
    return `<div class="${classes}" data-key="${k}" style="${bg}" title="${k}　${L('unit.min', { m: mins })}"></div>`
  }).join('')
}

// Every note there is, newest first, under the day it belongs to. Kept out of
// render(), which runs once a second while a countdown is going.
function renderNotes () {
  if (!settings) return
  const html = Object.keys(history).sort().reverse().map(key => {
    const noted = history[key].filter(s => s.n && s.n.length).reverse()
    if (!noted.length) return ''
    return `<h3>${prettyDate(key)}</h3>` + noted.map(s => `
      <button class="note" data-key="${key}" data-t="${s.t}">
        <span class="when">${clockTime(s.t)}　${L('unit.min', { m: s.m })}</span>
        <span class="tasks">${s.n.map(task => `<span>${esc(task)}</span>`).join('')}</span>
      </button>`).join('')
  }).join('')
  $('notes').innerHTML = html
  $('notes-empty').hidden = !!html
}

$('notes').addEventListener('click', e => {
  const row = e.target.closest('.note')
  if (row) api.openNote(row.dataset.key, Number(row.dataset.t))
})
$('rings').addEventListener('click', e => {
  const ring = e.target.closest('.ring[data-t]')
  if (ring) api.openNote(selected, Number(ring.dataset.t))
})

$('prev').addEventListener('click', () => { selected = shiftDay(selected, -1); render() })
$('next').addEventListener('click', () => {
  if (selected < todayKey()) { selected = shiftDay(selected, 1); render() }
})
$('today').addEventListener('click', () => { selected = todayKey(); render() })
$('heat').addEventListener('click', e => {
  const cell = e.target.closest('.cell')
  if (cell) { selected = cell.dataset.key; render() }
})

// A paused run does not move, so only a running one needs redrawing each second.
function setLive (s) {
  live = s && (s.state === 'running' || s.state === 'paused') ? s : null
  clearInterval(liveTick)
  liveTick = live && live.state === 'running' ? setInterval(render, 1000) : null
  render()
}

api.onHistoryChanged(h => { history = h; render(); renderNotes() })
api.onTimerLive(setLive)
api.onSettingsChanged(s => {
  const wasToday = selected === todayKey()
  settings = s
  // a new time zone can move today; stay on it, and never past it
  if (wasToday || selected > todayKey()) selected = todayKey()
  render()
  renderNotes()
})

Promise.all([api.getHistory(), api.getSettings(), api.getTimerState()]).then(([h, s, run]) => {
  history = h
  settings = s
  selected = todayKey()
  setLive(run)
  renderNotes()
})
