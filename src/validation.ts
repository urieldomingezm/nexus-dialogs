/**
 * Validación con aviso propio: reemplaza los globitos del navegador en cualquier formulario de la página,
 * sin cambiar el HTML (sigue mandando `required`, `type`, `pattern`, `min`, `setCustomValidity`…).
 *
 * ```ts
 * import { validation } from 'nexus-dialogs/validation'
 * validation() // una vez, al arrancar la app
 * ```
 * El mensaje de un campo se cambia con `data-msg="…"`. Los formularios de `form()` ya traen el suyo.
 */
import { h, uid } from './core/dom'
import { adopt } from './core/sheet'
import { VARS } from './styles'
import type { Scheme } from './types'

export type ValidationReason =
  | 'valueMissing'
  | 'typeMismatch'
  | 'patternMismatch'
  | 'tooShort'
  | 'tooLong'
  | 'rangeUnderflow'
  | 'rangeOverflow'
  | 'stepMismatch'
  | 'badInput'

export interface ValidationOptions {
  /** Dónde escuchar. Por omisión, todo el documento. */
  root?: Document | HTMLElement
  /** 'es' o 'en'. Por omisión, el `lang` de la página. */
  lang?: string
  scheme?: Scheme
  /** Mensajes propios por motivo. `{n}` se cambia por el límite (min, max, minlength…). */
  messages?: Partial<Record<ValidationReason | 'choose' | 'check' | 'file' | 'email' | 'url', string>>
}

const TEXTOS = {
  es: {
    valueMissing: 'Completa este campo.',
    choose: 'Elige una opción.',
    check: 'Marca esta casilla para continuar.',
    file: 'Elige un archivo.',
    email: 'Escribe un correo válido.',
    url: 'Escribe una dirección web completa.',
    typeMismatch: 'Revisa el formato.',
    patternMismatch: 'Revisa el formato.',
    tooShort: 'Escribe al menos {n} caracteres.',
    tooLong: 'Máximo {n} caracteres.',
    rangeUnderflow: 'El mínimo es {n}.',
    rangeOverflow: 'El máximo es {n}.',
    stepMismatch: 'Ese valor no está permitido.',
    badInput: 'Escribe un valor válido.',
  },
  en: {
    valueMissing: 'Fill in this field.',
    choose: 'Choose an option.',
    check: 'Check this box to continue.',
    file: 'Choose a file.',
    email: 'Enter a valid email address.',
    url: 'Enter a full web address.',
    typeMismatch: 'Check the format.',
    patternMismatch: 'Check the format.',
    tooShort: 'Enter at least {n} characters.',
    tooLong: 'Use {n} characters at most.',
    rangeUnderflow: 'The minimum is {n}.',
    rangeOverflow: 'The maximum is {n}.',
    stepMismatch: 'That value is not allowed.',
    badInput: 'Enter a valid value.',
  },
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

const BURBUJA =
  VARS +
  `
:host{all:initial;position:fixed;inset:auto;margin:0;padding:0;border:0;background:transparent;overflow:visible;z-index:2147483647;font:500 14px/1.4 var(--_font)}
.b{display:flex;gap:8px;align-items:flex-start;box-sizing:border-box;max-width:min(320px,calc(100vw - 16px));padding:9px 12px;background:var(--_bg);color:var(--_fg);
  border:1px solid var(--_error);border-radius:var(--_control-radius);box-shadow:var(--_shadow)}
.i{flex:none;width:18px;height:18px;border-radius:50%;background:var(--_error);color:#fff;font:700 12px/18px var(--_font);text-align:center}
`
const MARCA = '[data-nd-invalid]{outline:2px solid var(--nd-error,#d92d20)!important;outline-offset:1px}'

/** Activa los avisos propios. Devuelve la función que los quita. */
export function validation(o: ValidationOptions = {}): () => void {
  if (typeof document === 'undefined') return () => {}
  const root = o.root ?? document
  const idioma = (o.lang ?? document.documentElement.lang ?? '').startsWith('en') ? 'en' : 'es'
  const textos = { ...TEXTOS[idioma], ...o.messages }

  const marcados = new Map<Control, string | null>()
  let pendientes: Control[] = []
  let abierto: { el: Control; host: HTMLElement; observador: MutationObserver } | null = null

  const mensaje = (el: Control): string => {
    if (el.dataset.msg) return el.dataset.msg
    const v = el.validity
    if (v.customError) return el.validationMessage
    const tipo = el.type
    if (v.valueMissing) {
      if (tipo === 'checkbox') return textos.check
      if (tipo === 'radio' || el.tagName === 'SELECT') return textos.choose
      return tipo === 'file' ? textos.file : textos.valueMissing
    }
    if (v.typeMismatch) return tipo === 'email' ? textos.email : tipo === 'url' ? textos.url : textos.typeMismatch
    // Como el navegador: con `pattern`, el `title` explica el formato esperado.
    if (v.patternMismatch) return el.title || textos.patternMismatch
    const limite = (atributo: string) => el.getAttribute(atributo) ?? ''
    if (v.tooShort) return textos.tooShort.replace('{n}', limite('minlength'))
    if (v.tooLong) return textos.tooLong.replace('{n}', limite('maxlength'))
    if (v.rangeUnderflow) return textos.rangeUnderflow.replace('{n}', limite('min'))
    if (v.rangeOverflow) return textos.rangeOverflow.replace('{n}', limite('max'))
    if (v.stepMismatch) return textos.stepMismatch
    return v.badInput ? textos.badInput : el.validationMessage
  }

  /** Un campo escondido (archivo o casilla con diseño propio) se señala en su etiqueta. */
  const ancla = (el: Control): HTMLElement => {
    const r = el.getBoundingClientRect()
    return r.width > 2 && r.height > 2 ? el : ((el.labels?.[0] ?? el.parentElement ?? el) as HTMLElement)
  }

  const colocar = () => {
    if (!abierto) return
    const r = ancla(abierto.el).getBoundingClientRect()
    const s = abierto.host.style
    const ancho = abierto.host.offsetWidth
    const alto = abierto.host.offsetHeight
    const abajo = r.bottom + 6 + alto <= innerHeight || r.top < alto + 6
    s.left = `${Math.max(8, Math.min(r.left, innerWidth - ancho - 8))}px`
    s.top = `${abajo ? r.bottom + 6 : r.top - alto - 6}px`
  }

  const cerrar = () => {
    if (!abierto) return
    abierto.observador.disconnect()
    abierto.host.remove()
    removeEventListener('scroll', colocar, true)
    removeEventListener('resize', colocar)
    abierto = null
  }

  const desmarcar = (el: Control) => {
    if (!marcados.has(el)) return
    const antes = marcados.get(el)
    marcados.delete(el)
    el.removeAttribute('data-nd-invalid')
    el.removeAttribute('aria-invalid')
    if (antes) el.setAttribute('aria-describedby', antes)
    else el.removeAttribute('aria-describedby')
  }

  const mostrar = (el: Control) => {
    cerrar()
    const id = uid('nd-v')
    const host = h('div', { 'data-nexus-validation': true, 'data-scheme': o.scheme ?? 'light' })
    const sombra = host.attachShadow({ mode: 'open' })
    adopt(sombra, BURBUJA)
    sombra.appendChild(h('div', { class: 'b', role: 'alert' }, h('span', { class: 'i', 'aria-hidden': 'true' }, '!'), mensaje(el)))
    // El lector de pantalla necesita el texto en el mismo árbol que el campo.
    host.appendChild(h('span', { id, hidden: true }, mensaje(el)))
    // Dentro de un <dialog> modal, lo de afuera queda inerte y detrás.
    ;(el.closest('dialog') ?? document.body).appendChild(host)
    // popover lo sube a la capa superior: ningún overflow ni transform del sitio lo recorta.
    if (typeof host.showPopover === 'function') {
      host.setAttribute('popover', 'manual')
      host.showPopover()
    }
    const antes = marcados.get(el)
    el.setAttribute('aria-describedby', antes ? `${antes} ${id}` : id)
    const observador = new MutationObserver(() => !el.isConnected && cerrar())
    observador.observe(document.body, { childList: true, subtree: true })
    abierto = { el, host, observador }
    addEventListener('scroll', colocar, true)
    addEventListener('resize', colocar)
    colocar()
  }

  const marcar = (el: Control) => {
    if (!marcados.has(el)) marcados.set(el, el.getAttribute('aria-describedby'))
    el.setAttribute('data-nd-invalid', '')
    el.setAttribute('aria-invalid', 'true')
  }

  const alInvalidar = (e: Event) => {
    const el = e.target as Control
    if (!el.validity) return
    e.preventDefault()
    marcar(el)
    pendientes.push(el)
    // El navegador avisa campo por campo; al terminar, el aviso va en el primero.
    if (pendientes.length === 1)
      setTimeout(() => {
        const primero = pendientes[0]
        pendientes = []
        if (!primero?.isConnected) return
        // Al cancelar el globito, el navegador tampoco mueve el foco: se hace aquí.
        ancla(primero).scrollIntoView({ block: 'nearest' })
        primero.focus({ preventScroll: true })
        mostrar(primero)
      })
  }

  const alCambiar = (e: Event) => {
    const el = e.target as Control
    if (abierto?.el === el) cerrar()
    if (!marcados.has(el)) return
    // En un grupo de radios, elegir uno corrige a todos.
    for (const m of marcados.keys()) if (m === el || (m.name && m.name === el.name)) m.validity.valid && desmarcar(m)
  }
  const alSalir = (e: Event) => abierto?.el === e.target && cerrar()
  const alReiniciar = (e: Event) => {
    cerrar()
    for (const el of [...marcados.keys()]) if (el.form === e.target) desmarcar(el)
  }
  const alTeclear = (e: Event) => (e as KeyboardEvent).key === 'Escape' && cerrar()

  adopt(document, MARCA)
  const escuchas: [string, (e: Event) => unknown][] = [
    ['invalid', alInvalidar],
    ['input', alCambiar],
    ['change', alCambiar],
    ['focusout', alSalir],
    ['reset', alReiniciar],
    ['keydown', alTeclear],
  ]
  for (const [tipo, f] of escuchas) root.addEventListener(tipo, f, true)

  return () => {
    for (const [tipo, f] of escuchas) root.removeEventListener(tipo, f, true)
    cerrar()
    for (const el of [...marcados.keys()]) desmarcar(el)
    pendientes = []
  }
}
