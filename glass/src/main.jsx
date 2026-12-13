// Puente entre Saldo (HTML/JS sin framework) y Liquid Glass UI (React), igual que en FitGeek.
// La app sigue pintando su HTML; esto lo «viste» de cristal: cada control original queda oculto y
// su gemelo le reenvía las pulsaciones. Sin este script la app funciona igual.
// glass/lib/ es la librería copiada tal cual (MIT): no editar.
import { createPortal, flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { setGlassTempo } from '../lib/engine'
import { GlassButton } from '../lib/glass-button'
import { GlassLens } from '../lib/glass-lens'
import { GlassSelect } from '../lib/glass-select'
import { GlassSlideToConfirm } from '../lib/glass-slide-to-confirm'
import { GlassToaster, toast } from '../lib/glass-toast'
import './glass.css'

// ---- lentes ----------------------------------------------------------------
/** Pone la píldora plana (lo que la lente mueve) en la opción marcada. */
function mark(box, selector, isOn) {
  box.classList.add('lg')
  for (const b of box.querySelectorAll(selector)) {
    const on = isOn(b)
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', on)
    let hl = b.querySelector(':scope > [data-glass-highlight]')
    if (on && !hl) {
      hl = document.createElement('span')
      hl.className = 'lg-hl'
      hl.setAttribute('data-glass-highlight', '')
      b.prepend(hl)
    } else if (!on && hl) hl.remove()
  }
}

let navRoot = null
function nav() {
  const bar = document.getElementById('nav')
  if (!bar.querySelector('.nav-item')) return
  navRoot ||= createRoot(document.createElement('div'))
  mark(bar, '.nav-item', (a) => a.classList.contains('active'))
  const tab = bar.querySelector('.nav-item.active')?.getAttribute('href')
  flushSync(() => navRoot.render(createPortal(<GlassLens value={tab} />, bar)))
}

// La app reemplaza el HTML al repintar: el selector se conserva entero para que la lente pueda viajar.
const segs = new Map()
function segment(el) {
  const buttons = [...el.querySelectorAll(':scope > button')]
  const key = buttons.map((b) => b.textContent).join('|')
  const on = buttons.findIndex((b) => b.classList.contains('on'))
  let k = segs.get(key)
  if (!k) {
    k = { el, root: createRoot(document.createElement('div')) }
    segs.set(key, k)
  } else if (k.el !== el) {
    k.el.querySelectorAll(':scope > button').forEach((b, i) => b.classList.toggle('on', i === on))
    el.replaceWith(k.el)
  } else if (k.on === on) return
  k.on = on
  k.el.querySelectorAll('.seg-thumb').forEach((n) => n.remove())
  mark(k.el, ':scope > button', (b) => b.classList.contains('on'))
  flushSync(() => k.root.render(createPortal(<GlassLens value={String(on)} />, k.el)))
}

// ---- controles dentro de las pantallas y las hojas ---------------------------
const twins = new Set()

function twin(orig, cls, signature, view) {
  let k = orig._lg
  if (!k) {
    const host = document.createElement('div')
    host.className = `lg-host ${cls}`
    k = orig._lg = { host, root: createRoot(host) }
    twins.add(k)
    orig.classList.add('lg-orig')
    orig.after(host)
  } else if (k.signature === signature && k.host.isConnected) return
  else if (!k.host.isConnected) orig.after(k.host)
  k.signature = signature
  flushSync(() => k.root.render(view()))
}

/** La app pide confirmación al borrar: deslizar ya es la confirmación. */
function clickConfirmed(el) {
  const ask = window.confirm
  window.confirm = () => true
  try {
    el.click()
  } finally {
    window.confirm = ask
  }
}

const SLIDE = { deleteExpense: 'Desliza para eliminar', resetData: 'Desliza para borrar todo', deletePayment: 'Desliza para deshacer' }

function optionLabel(o, box) {
  // El icono de la categoría ya lo dibuja la app en su propio desplegable.
  const icon = o.dataset.icon && box?.icons?.[o.dataset.icon]
  return icon ? (
    <span className="lg-opt">
      <span className="cat-ic sm" style={{ '--c': o.dataset.color }} dangerouslySetInnerHTML={{ __html: icon }} />
      {o.textContent}
    </span>
  ) : (
    o.textContent
  )
}

function enhance(scope) {
  for (const el of scope.querySelectorAll('.seg')) segment(el)

  for (const sel of scope.querySelectorAll('select[data-enhanced]')) {
    const picker = sel.nextElementSibling?.classList.contains('picker') ? sel.nextElementSibling : null
    if (!picker) continue
    const options = [...sel.options]
    const signature = `${sel.value}|${options.map((o) => o.value + o.textContent).join(',')}`
    const icons = {}
    for (const o of options) if (o.dataset.icon) icons[o.dataset.icon] = window.saldoIcon?.(o.dataset.icon) || ''
    twin(picker, 'lg-select', signature, () => (
      <GlassSelect
        className="!w-full"
        label={<span className="lg-sr">Opciones</span>}
        options={options.map((o) => ({ value: o.value || '__none', label: optionLabel(o, { icons }) }))}
        value={sel.value || '__none'}
        onValueChange={(v) => {
          if (v === null) return
          sel.value = v === '__none' ? '' : v
          sel.dispatchEvent(new Event('change', { bubbles: true }))
        }}
      />
    ))
  }

  for (const el of scope.querySelectorAll('.btn.danger-ghost[data-act], .btn.danger[data-act]')) {
    const label = SLIDE[el.dataset.act] || `Desliza para ${el.textContent.trim().toLowerCase()}`
    twin(el, 'lg-slide', label, () => (
      <GlassSlideToConfirm size="lg" hint={false} fillClassName="bg-[#ff453a] text-white" onConfirm={() => clickConfirmed(el)}>
        {label}
      </GlassSlideToConfirm>
    ))
  }

  for (const el of scope.querySelectorAll('.btn.primary, .btn.in')) {
    const html = el.innerHTML
    twin(el, 'lg-btn', `${html}|${el.disabled}`, () => (
      <GlassButton material="tinted" size="lg" disabled={el.disabled} className="bg-[var(--acc)] text-white" onClick={() => el.click()}>
        <span className="lg-lbl" dangerouslySetInnerHTML={{ __html: html }} />
      </GlassButton>
    ))
  }

  for (const k of twins) {
    if (!k.host.isConnected) {
      twins.delete(k)
      queueMicrotask(() => k.root.unmount())
    }
  }
}

// ---- arranque ----------------------------------------------------------------
setGlassTempo('quick')
document.documentElement.dataset.theme = 'dark'
document.body.classList.add('lg-on')
document.querySelectorAll('.nav-lens').forEach((n) => n.remove())

const toasts = document.createElement('div')
document.body.append(toasts)
flushSync(() =>
  createRoot(toasts).render(<GlassToaster side="bottom" align="center" offset={96} gather={false} labels={{ less: 'Mostrar menos', clear: 'Borrar' }} aria-label="Avisos" />),
)

const scopes = ['view', 'sheetBody'].map((id) => document.getElementById(id))
for (const scope of scopes) {
  new MutationObserver(() => enhance(scope)).observe(scope, { childList: true, subtree: true })
}
// Cuando la app cambia un desplegable por su cuenta (p. ej. al elegir un contacto), el gemelo se actualiza.
document.addEventListener('change', () => queueMicrotask(() => scopes.forEach(enhance)))

window.Glass = { nav, toast: (t) => toast(t, { duration: 2600 }) }
nav()
scopes.forEach(enhance)
