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

// flex-basis 100%: en un contenedor que envuelve, el aviso ocupa su propio renglón.
const AVISO =
  VARS +
  `
:host{all:initial;display:block;flex-basis:100%;margin:5px 0 0;font:600 13px/1.4 var(--_font);text-align:start}
.b{display:flex;gap:6px;align-items:flex-start;color:var(--_error)}
.i{flex:none;width:18px;height:18px;border-radius:50%;background:var(--_error);color:#fff;font:700 12px/18px var(--_font);text-align:center}
`
const MARCA = '[data-nd-invalid]{outline:2px solid var(--nd-error,#d92d20)!important;outline-offset:1px}'

/**
 * Después de qué elemento va el aviso: después del campo, pero sin meterlo como una columna o celda más
 * cuando el campo está en una fila flex o en una rejilla (p. ej. con un prefijo o un botón al lado).
 */
function lugar(el: Control): HTMLElement {
  const envoltura = el.closest('label')
  let a: HTMLElement = envoltura ?? el
  // Casillas y radios llevan su texto al lado, en un <label> aparte.
  if (!envoltura && (el.type === 'checkbox' || el.type === 'radio') && el.labels?.[0]?.parentElement === el.parentElement) a = el.labels[0]
  while (a.parentElement && !a.parentElement.matches('form,dialog,body,fieldset')) {
    const e = getComputedStyle(a.parentElement)
    const enFila =
      (e.display.includes('flex') && !e.flexDirection.startsWith('column') && !e.flexWrap.startsWith('wrap')) || e.display.includes('grid')
    if (!enFila) break
    a = a.parentElement
  }
  return a
}

/** Activa los avisos propios. Devuelve la función que los quita. */
export function validation(o: ValidationOptions = {}): () => void {
  if (typeof document === 'undefined') return () => {}
  const root = o.root ?? document
  const idioma = (o.lang ?? document.documentElement.lang ?? '').startsWith('en') ? 'en' : 'es'
  const textos = { ...TEXTOS[idioma], ...o.messages }

  /** Cada campo con error: su aviso (los radios de un grupo comparten uno) y lo que tenía en aria-describedby. */
  const marcados = new Map<Control, { aviso: HTMLElement | null; antes: string | null }>()
  let pendientes: Control[] = []
  let observador: MutationObserver | null = null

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

  const texto = (aviso: HTMLElement, t: string) => {
    const caja = aviso.shadowRoot!.querySelector('.t')!
    if (caja.textContent !== t) caja.textContent = t
  }

  const crearAviso = (el: Control): HTMLElement => {
    const host = h('div', { id: uid('nd-v'), 'data-nexus-validation': true, 'data-scheme': o.scheme ?? 'light' })
    const sombra = host.attachShadow({ mode: 'open' })
    adopt(sombra, AVISO)
    sombra.appendChild(h('div', { class: 'b' }, h('span', { class: 'i', 'aria-hidden': 'true' }, '!'), h('span', { class: 't' })))
    lugar(el).after(host)
    return host
  }

  const desmarcar = (el: Control) => {
    const m = marcados.get(el)
    if (!m) return
    marcados.delete(el)
    m.aviso?.remove()
    el.removeAttribute('data-nd-invalid')
    el.removeAttribute('aria-invalid')
    if (m.antes) el.setAttribute('aria-describedby', m.antes)
    else el.removeAttribute('aria-describedby')
    if (!marcados.size) observador?.disconnect()
  }

  const marcar = (el: Control) => {
    let m = marcados.get(el)
    if (!m) {
      const delGrupo = el.type === 'radio' && [...marcados.keys()].some((x) => x.name === el.name && x.form === el.form)
      m = { aviso: delGrupo ? null : crearAviso(el), antes: el.getAttribute('aria-describedby') }
      marcados.set(el, m)
      el.setAttribute('data-nd-invalid', '')
      el.setAttribute('aria-invalid', 'true')
      if (m.aviso) el.setAttribute('aria-describedby', m.antes ? `${m.antes} ${m.aviso.id}` : m.aviso.id)
    }
    if (m.aviso) texto(m.aviso, mensaje(el))
  }

  /** Si la página quita el campo (un v-if, por ejemplo), su aviso se va con él. */
  const vigilar = () => {
    observador ??= new MutationObserver(() => {
      for (const el of [...marcados.keys()]) if (!el.isConnected) desmarcar(el)
    })
    observador.observe(document.body, { childList: true, subtree: true })
  }

  const alInvalidar = (e: Event) => {
    const el = e.target as Control
    if (!el.validity) return
    e.preventDefault()
    pendientes.push(el)
    // El navegador avisa campo por campo; los avisos se ponen al terminar.
    if (pendientes.length === 1)
      setTimeout(() => {
        const campos = pendientes.filter((c) => c.isConnected)
        pendientes = []
        if (!campos.length) return
        for (const c of [...marcados.keys()]) if (c.validity.valid) desmarcar(c)
        campos.forEach(marcar)
        vigilar()
        // Al cancelar el globito, el navegador tampoco mueve el foco: se hace aquí.
        const primero = campos[0]
        primero.focus({ preventScroll: true })
        ;(marcados.get(primero)?.aviso ?? primero).scrollIntoView({ block: 'nearest' })
      })
  }

  const alCambiar = (e: Event) => {
    const el = e.target as Control
    if (!el.validity) return
    // En un grupo de radios, elegir uno corrige a todos.
    for (const [c, m] of [...marcados]) {
      if (c !== el && !(el.type === 'radio' && c.name === el.name && c.form === el.form)) continue
      if (c.validity.valid) desmarcar(c)
      else if (m.aviso) texto(m.aviso, mensaje(c))
    }
  }
  const limpiar = (e: Event) => {
    for (const el of [...marcados.keys()]) if (el.form === e.target) desmarcar(el)
  }

  adopt(document, MARCA)
  const escuchas: [string, (e: Event) => unknown][] = [
    ['invalid', alInvalidar],
    ['input', alCambiar],
    ['change', alCambiar],
    ['submit', limpiar],
    ['reset', limpiar],
  ]
  for (const [tipo, f] of escuchas) root.addEventListener(tipo, f, true)

  return () => {
    for (const [tipo, f] of escuchas) root.removeEventListener(tipo, f, true)
    for (const el of [...marcados.keys()]) desmarcar(el)
    pendientes = []
  }
}
