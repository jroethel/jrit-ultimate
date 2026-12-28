const PLACES = {
  agent: ['Conversation', 25, 16, 53, 58],
  inbox: ['Inbox', 25, 0, 9, 15],
  open: ['Open', 34, 0, 9, 15],
  done: ['Done', 43, 0, 9, 15],
  artifacts: ['Artifacts', 52, 0, 9, 15],
  canvas: ['Canvas', 61, 0, 9, 15],
  system: ['System', 70, 0, 9, 15],
  settings: ['Settings', 79, 0, 9, 15],
  commands: ['⌘K', 90, 0, 10, 15],
  projects: ['Projects', 0, 16, 8, 74],
  sidebar: ['Sidebar', 8, 16, 16, 74],
  prompt: ['Prompt box', 25, 70, 53, 20],
  panel: ['Right panel', 79, 16, 21, 74],
  status: ['Bottom bar', 0, 90, 100, 10],
}
const TABS = ['inbox', 'open', 'done', 'artifacts', 'canvas', 'system', 'settings', 'commands']
const BODY = ['projects', 'sidebar', 'agent', 'panel', 'prompt']

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const placesOf = (item) => item.dataset.at.split(' ')
const nameOf = (place) => PLACES[place]?.[0] ?? `Unknown place "${place}"`

const items = [...document.querySelectorAll('article [data-at]')]
const articles = [...document.querySelectorAll('article')]

for (const item of document.querySelectorAll('[data-at]')) {
  const picture = make('span', { ariaHidden: 'true' })
  for (const place of placesOf(item)) {
    const [, left, top, width, height] = PLACES[place] ?? []
    const lit = make('i')
    lit.style.cssText = `left:${left}%;top:${top}%;width:${width}%;height:${height}%`
    picture.append(lit)
  }
  const words = make('div', {}, ...item.childNodes)
  item.append(
    make('div', { className: 'at' }, picture, placesOf(item).map(nameOf).join(', ')),
    words,
  )
}

const spot = (place) => {
  const count = items.filter((item) => placesOf(item).includes(place)).length
  const button = make('button', { type: 'button', className: count ? 'has' : '' }, nameOf(place))
  button.dataset.place = place
  if (count) button.append(make('b', {}, String(count)))
  button.ariaPressed = 'false'
  button.addEventListener('click', () =>
    show(button.ariaPressed === 'true' ? undefined : place, true),
  )
  return button
}
const group = (className, places) => make('div', { className }, ...places.map(spot))
const map = document.querySelector('.map')
map.append(group('tabs', TABS), group('body', BODY), group('bar', ['status']))

document
  .querySelector('.dates')
  .prepend(
    ...articles.map((article) =>
      make(
        'a',
        { href: `#${article.id}`, className: article.querySelector('[data-at]') ? 'shows' : '' },
        article.querySelector('time').textContent.split(',')[0],
      ),
    ),
  )

const found = document.querySelector('.found')
const other = document.querySelector('.pages a:not([aria-current])')

function show(place, move) {
  for (const button of map.querySelectorAll('button'))
    button.ariaPressed = String(button.dataset.place === place)
  for (const item of items) item.hidden = Boolean(place) && !placesOf(item).includes(place)
  for (const article of articles) {
    article.hidden = Boolean(place) && !article.querySelector('[data-at]:not([hidden])')
    for (const part of article.querySelectorAll('details, footer, :scope > p'))
      part.hidden = Boolean(place)
  }
  document.querySelector('.dates').hidden = Boolean(place)
  found.hidden = !place
  if (!place) return
  const count = items.filter((item) => !item.hidden).length
  const back = make('button', { type: 'button' }, 'Show everything')
  back.addEventListener('click', () => {
    show()
    map.querySelector(`[data-place="${place}"]`).focus()
  })
  const link = make(
    'a',
    { href: `${other.getAttribute('href')}#at-${place}` },
    `Look there: ${other.textContent.trim()}`,
  )
  found.replaceChildren(
    count
      ? `${nameOf(place)}: ${count === 1 ? '1 new thing' : `${count} new things`} on this page. Not what you saw?`
      : `${nameOf(place)}: nothing new on this page.`,
    make('span', {}, link, back),
  )
  if (move) found.scrollIntoView({ block: 'start' })
}

for (const part of document.querySelectorAll('.where, .dates')) part.hidden = false

const follow = () => {
  const place = /^#at-(\w+)$/.exec(location.hash)?.[1]
  show(place in PLACES ? place : undefined, true)
  if (!place) document.getElementById(location.hash.slice(1))?.scrollIntoView()
}
for (const link of document.querySelectorAll('a[href^="#"]'))
  link.addEventListener('click', () => show())
addEventListener('hashchange', follow)
if (location.hash) follow()
