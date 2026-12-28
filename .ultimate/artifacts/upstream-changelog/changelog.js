const DAYS_ON_THE_PAGE = 30
const PLACES = {
  agent: ['Conversation', 25, 16, 53, 58],
  inbox: ['Inbox', 25, 0, 8, 15],
  open: ['Open', 33, 0, 8, 15],
  done: ['Done', 41, 0, 8, 15],
  artifacts: ['Artifacts', 49, 0, 8, 15],
  canvas: ['Canvas', 57, 0, 8, 15],
  system: ['System', 65, 0, 8, 15],
  changelog: ['Changelog', 73, 0, 8, 15],
  settings: ['Settings', 81, 0, 8, 15],
  commands: ['⌘K', 91, 0, 9, 15],
  projects: ['Projects', 0, 16, 8, 74],
  sidebar: ['Sidebar', 8, 16, 16, 74],
  prompt: ['Prompt box', 25, 70, 53, 20],
  panel: ['Right panel', 79, 16, 21, 74],
  status: ['Bottom bar', 0, 90, 100, 10],
}
const TABS = 'inbox open done artifacts canvas system changelog settings commands'.split(' ')
const BODY = 'projects sidebar agent panel prompt'.split(' ')
const KINDS = {
  all: ['Everything'],
  screen: ['On screen', 'What you can see or click'],
  agents: ['Agents', 'How they work and what they may do'],
  settings: ['Settings', 'What you can switch or change'],
  skills: ['Skills', 'What agents newly know how to do'],
  fixes: ['Fixes and upkeep', 'What broke, got faster or was renewed'],
  kept: ['Where the two differ', 'What this fork kept its own way, or shares with upstream'],
}
const VIEWS = {
  all: ['All', 'Everything that changed, whoever made it, newest first.'],
  upstream: ['From upstream', 'What this fork took in from the original project, newest first.'],
  fork: ['From this fork', 'What was built here, on top of upstream, newest first.'],
  setup: [
    'Your setup',
    'What changed in your own settings and agents, from this project’s Done tab. It shows only here in the app and is never published.',
  ],
}
const WHO = { upstream: 'Upstream', fork: 'This fork', setup: 'Your setup' }

const state = { view: 'all', kind: 'all', place: undefined, earlier: false }
const data = globalThis.CHANGELOG ?? { entries: [] }
const $ = (selector) => document.querySelector(selector)
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const dayOf = (time) => new Date(time).toLocaleDateString('en-CA')
const lastDay = () => {
  const day = new Date()
  day.setDate(day.getDate() - DAYS_ON_THE_PAGE)
  return dayOf(day)
}
const named = (date) =>
  new Date(`${date}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

const isEarlier = (entry) => entry.date < lastDay()
const inView = (entry) => state.view === 'all' || entry.by === state.view
const inKind = (entry, kind = state.kind) =>
  kind === 'all' ||
  entry.about === kind ||
  (kind === 'settings' && Boolean(entry.at?.includes('settings')))
const inPlace = (entry, place = state.place) => !place || Boolean(entry.at?.includes(place))
const source = () => (state.view === 'setup' ? data.setup : data.entries)
const onPage = () =>
  source().filter((entry) => inView(entry) && isEarlier(entry) === state.earlier)

const set = (change) => {
  Object.assign(state, change)
  draw()
}
const button = (label, pressed, change, ...more) => {
  const node = make('button', { type: 'button', onclick: () => set(change) }, label, ...more)
  if (pressed !== undefined) node.ariaPressed = String(pressed)
  return node
}
const prose = (text) =>
  text.split('`').map((part, index) => (index % 2 ? make('code', {}, part) : part))

const spot = (place) => {
  const here = onPage().filter((entry) => inKind(entry) && inPlace(entry, place))
  const counts = make('span')
  for (const by of ['upstream', 'fork']) {
    const count = here.filter((entry) => entry.by === by).length
    if (count)
      counts.append(make('i', { className: `n ${by}`, title: VIEWS[by][0] }, String(count)))
  }
  const pressed = state.place === place
  const node = button(PLACES[place][0], pressed, { place: pressed ? undefined : place }, counts)
  node.dataset.place = place
  node.className = here.length ? 'has' : ''
  return node
}
const group = (className, places) => make('div', { className }, ...places.map(spot))

const row = (entry) => {
  const where = make('div', { className: 'at' })
  if (entry.at) {
    const picture = make('span', { ariaHidden: 'true' })
    for (const place of entry.at) {
      const [, left, top, width, height] = PLACES[place]
      const lit = make('i')
      lit.style.cssText = `left:${left}%;top:${top}%;width:${width}%;height:${height}%`
      picture.append(lit)
    }
    where.append(picture, entry.at.map((place) => PLACES[place][0]).join(', '))
  } else where.append(KINDS[entry.about]?.[0] ?? 'Your setup')
  const text = make('div', { className: 'text' })
  if (entry.new) text.append(make('mark', {}, 'New'), ' ')
  if (entry.name) text.append(make('b', {}, `${entry.name}:`), ' ')
  text.append(...prose(entry.text))
  if (entry.checked === false)
    text.append(make('small', {}, 'From the code, not tried in the app.'))
  if (entry.image)
    text.append(
      make(
        'figure',
        {},
        make('img', { src: data.images?.[entry.image] ?? entry.image, alt: entry.alt }),
      ),
    )
  const who = make('span', { className: 'who' }, WHO[entry.by])
  return make('div', { className: `entry ${entry.by}` }, who, where, text)
}

function draw() {
  const focused = document.activeElement?.closest('[role=group]')
  const at = focused && [...focused.querySelectorAll('button')].indexOf(document.activeElement)
  const setup = state.view === 'setup'
  if (setup) Object.assign(state, { kind: 'all', place: undefined })
  document.documentElement.dataset.view = state.view
  $('#lead').textContent = VIEWS[state.view][1]
  const views = Object.entries(VIEWS).filter(([id]) => id !== 'setup' || data.setup)
  $('.views').replaceChildren(
    ...views.map(([id, [name]]) => button(name, state.view === id, { view: id })),
  )
  const list = onPage()
  const shown = list.filter((entry) => inKind(entry) && inPlace(entry))
  $('.kinds').replaceChildren(
    ...Object.entries(KINDS).map(([id, [name, hint]]) =>
      button(
        make('span', {}, name, ...(hint ? [make('small', {}, hint)] : [])),
        state.kind === id,
        { kind: id, place: undefined },
        make('b', {}, String(list.filter((entry) => inKind(entry, id)).length)),
      ),
    ),
  )
  const both = list.filter((entry) => entry.about !== 'settings' && inKind(entry, 'settings')).length
  $('#both').textContent = both
    ? `${plural(both, 'change')} on screen ${both === 1 ? 'is' : 'are'} in Settings and ${both === 1 ? 'counts' : 'count'} in both.`
    : ''
  $('.map').replaceChildren(
    group('tabs', TABS),
    group('body', BODY),
    group('bar', ['status']),
  )
  const tries = list.filter((entry) => entry.try).slice(0, 4)
  $('.try div').replaceChildren(...tries.map((entry) => row({ ...entry, image: undefined })))
  $('.start').hidden = setup
  $('.together').hidden = setup
  const filtered = state.kind !== 'all' || state.place
  $('.try').hidden = setup || filtered || !tries.length

  const words = [
    state.earlier && 'Earlier',
    VIEWS[state.view][0],
    state.kind !== 'all' && KINDS[state.kind][0],
    state.place && PLACES[state.place][0],
  ]
  const fresh = shown.filter((entry) => entry.new).length
  $('.now').replaceChildren(
    `${words.filter(Boolean).join(', ')}: ${plural(shown.length, 'change')}${fresh ? `, ${fresh} new since your last visit` : ''}`,
    ...(filtered ? [button('Show everything', undefined, { kind: 'all', place: undefined })] : []),
    ...(state.earlier ? [button('Back to the newest', undefined, { earlier: false })] : []),
  )

  const days = Map.groupBy(shown, (entry) => entry.date)
  $('#days').replaceChildren(
    ...[...days].map(([date, entries]) =>
      make('article', {}, make('h2', {}, make('time', { dateTime: date }, named(date))), ...entries.map(row)),
    ),
  )
  if (setup && !shown.length)
    $('#days').append('Nothing yet: this project’s Done tab has no settings changes.')
  $('.dates').replaceChildren(
    ...[...days.keys()].map((date, index) =>
      make(
        'button',
        { type: 'button', onclick: () => $('#days').children[index].scrollIntoView() },
        named(date),
      ),
    ),
  )

  const older = source().filter((entry) => inView(entry) && isEarlier(entry))
  $('#fall').replaceChildren(
    ...(state.earlier
      ? []
      : older.length
        ? [button(`Earlier: ${plural(older.length, 'change')}`, undefined, { earlier: true })]
        : [`After ${DAYS_ON_THE_PAGE} days a change moves from here to a page called Earlier. Nothing is deleted.`]),
  )
  focused?.querySelectorAll('button')[at]?.focus()
}

addEventListener('message', (event) => {
  if (event.source !== parent || !Object.hasOwn(VIEWS, event.data?.view ?? '')) return
  set({ view: event.data.view, kind: 'all', place: undefined, earlier: false })
  scrollTo(0, 0)
})

async function start() {
  if (!globalThis.CHANGELOG) {
    const answer = await fetch('entries.txt', { cache: 'no-cache' })
    if (!answer.ok) throw new Error(`entries.txt answered ${answer.status}`)
    const lines = (await answer.text()).split('\n').filter(Boolean)
    data.entries = lines.map((line) => JSON.parse(line))
  }
  for (const list of [data.entries, data.setup])
    list?.reverse().sort((a, b) => b.date.localeCompare(a.date))
  draw()
}
start().catch((error) => {
  $('#lead').textContent = `The changes could not be loaded: ${error.message}. Reload the page.`
})
