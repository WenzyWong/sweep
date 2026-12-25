const $ = id => document.getElementById(id)
document.body.classList.add(api.platform === 'darwin' ? 'mac' : 'win')

const MAX_SUGGESTIONS = 10

let settings = null
let target = null          // the session being noted: { key, t, m, tasks, recent }
let waiting = false        // another run finished while this note was being written
let pool = []              // every task on offer: this session's own, then recent ones
let picked = new Set()
let changed = false

const L = (key, vars) => window.t(settings ? settings.lang : 'en', key, vars)

function load (tg) {
  target = tg
  waiting = false
  picked = new Set(tg.tasks)
  pool = [...new Set([...tg.tasks, ...tg.recent])]
  changed = false
  $('task').value = ''
  render()
  $('task').focus()
}

function render () {
  if (!settings || !target) return
  const scheme = window.findScheme(settings.schemeId, settings.customSchemes)
  document.documentElement.style.setProperty('--accent', scheme.sector)
  window.applyDom(document, settings.lang)
  document.title = L('win.note')
  const time = new Intl.DateTimeFormat(window.localeOf(settings.lang),
    { hour: '2-digit', minute: '2-digit', timeZone: settings.timeZone || undefined }).format(new Date(target.t))
  $('heading').textContent = `${time}  ·  ${L('unit.min', { m: target.m })}`
  renderChips()
}

// Typing narrows the suggestions; whatever is already picked always stays.
function renderChips () {
  const query = $('task').value.trim().toLowerCase()
  let room = MAX_SUGGESTIONS
  const shown = pool.filter(task =>
    picked.has(task) || (task.toLowerCase().includes(query) && room-- > 0))
  $('chips').replaceChildren(...shown.map(task => {
    const chip = document.createElement('button')
    chip.className = 'chip-task' + (picked.has(task) ? ' on' : '')
    chip.setAttribute('aria-pressed', picked.has(task))
    chip.textContent = task
    chip.title = task
    chip.addEventListener('click', () => {
      if (!picked.delete(task)) picked.add(task)
      changed = true
      $('task').value = ''
      renderChips()
      $('task').focus()
    })
    return chip
  }))
}

// Turn what is typed into a picked task, reusing one that is already there.
function addTyped () {
  const text = $('task').value.trim()
  if (!text) return false
  const known = pool.find(task => task.toLowerCase() === text.toLowerCase())
  if (!known) pool.unshift(text)
  picked.add(known || text)
  changed = true
  $('task').value = ''
  renderChips()
  return true
}

// The waiting session is fetched afresh, so that the tasks just saved are
// already among its suggestions.
async function done () {
  const tg = waiting && await api.getNoteTarget()
  if (tg) load(tg)
  else window.close()
}

async function save () {
  addTyped()
  await api.saveNote(target.key, target.t, pool.filter(task => picked.has(task)))
  done()
}

$('task').addEventListener('input', renderChips)
$('save').addEventListener('click', save)
$('skip').addEventListener('click', done)

// Enter adds what is typed, and saves once there is nothing left to add. While
// an input method is composing, both keys belong to it and not to this window.
window.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape') done()
  else if (e.key === 'Enter' && e.target === $('task') && !addTyped()) save()
})

// Another session wants noting. Do not pull a half-written note away for it.
api.onNoteTarget(tg => {
  if (changed || $('task').value.trim()) waiting = true
  else load(tg)
})
api.onSettingsChanged(s => { settings = s; render() })

Promise.all([api.getSettings(), api.getNoteTarget()]).then(([s, tg]) => {
  settings = s
  if (tg) load(tg)
})
