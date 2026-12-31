import { afterEach, describe, expect, it, vi } from 'vitest'
import { validation } from '../../src/validation'

let quitar = () => {}
afterEach(() => {
  quitar()
  document.body.innerHTML = ''
})

const montar = (html: string) => {
  document.body.innerHTML = `<form>${html}</form>`
  return document.querySelector('form')!
}
const avisos = () => [...document.querySelectorAll('[data-nexus-validation]')].map((a) => a.shadowRoot!.querySelector('.t')!.textContent)
/** El aviso que va justo después de un campo. */
const aviso = (despues = document.querySelector('[data-nd-invalid]')) =>
  despues?.nextElementSibling?.shadowRoot?.querySelector('.t')?.textContent
const pausa = () => new Promise((r) => setTimeout(r, 5))
/** happy-dom no dispara `invalid` como los navegadores en todos los casos: se dispara a mano. */
const invalidar = async (...els: Element[]) => {
  const eventos = els.map(() => new Event('invalid', { cancelable: true }))
  els.forEach((el, i) => el.dispatchEvent(eventos[i]))
  await pausa()
  return eventos
}

describe('validation', () => {
  it('cancela el globito, pone un aviso bajo cada campo y los marca', async () => {
    const f = montar('<input name="a" required><input name="b" required>')
    quitar = validation({ lang: 'es' })
    const [a, b] = f.querySelectorAll('input')
    const eventos = await invalidar(a, b)
    expect(eventos.every((e) => e.defaultPrevented)).toBe(true)
    expect(avisos()).toEqual(['Completa este campo.', 'Completa este campo.'])
    expect(a.nextElementSibling?.hasAttribute('data-nexus-validation')).toBe(true)
    expect(document.activeElement).toBe(a)
    expect(a.getAttribute('aria-invalid')).toBe('true')
    expect(b.getAttribute('aria-invalid')).toBe('true')
  })

  it('el mensaje depende del campo y data-msg manda', async () => {
    const f = montar(
      '<select required><option value="">Elige…</option></select><input type="checkbox" required><input required data-msg="Falta el folio.">',
    )
    quitar = validation({ lang: 'es' })
    const [s, c, t] = [...f.children]
    await invalidar(s)
    expect(aviso(s)).toBe('Elige una opción.')
    await invalidar(c)
    expect(aviso(c)).toBe('Marca esta casilla para continuar.')
    await invalidar(t)
    expect(aviso(t)).toBe('Falta el folio.')
  })

  it('al corregir se quita el aviso y se restaura aria-describedby', async () => {
    const f = montar('<input required aria-describedby="ayuda">')
    quitar = validation()
    const a = f.querySelector('input')!
    await invalidar(a)
    expect(a.getAttribute('aria-describedby')).toMatch(/^ayuda nd-v/)
    a.value = 'listo'
    a.dispatchEvent(new Event('input', { bubbles: true }))
    expect(avisos()).toEqual([])
    expect(a.hasAttribute('aria-invalid')).toBe(false)
    expect(a.getAttribute('aria-describedby')).toBe('ayuda')
  })

  it('dentro de un <dialog> el aviso queda adentro, y quitar() lo deja como estaba', async () => {
    document.body.innerHTML = '<dialog open><form><input required></form></dialog>'
    const espia = vi.fn()
    quitar = validation()
    const a = document.querySelector('input')!
    await invalidar(a)
    expect(document.querySelector('dialog [data-nexus-validation]')).toBeTruthy()
    quitar()
    expect(document.querySelector('[data-nexus-validation]')).toBeNull()
    expect(a.hasAttribute('data-nd-invalid')).toBe(false)
    a.addEventListener('invalid', (e) => espia(e.defaultPrevented))
    await invalidar(a)
    expect(espia).toHaveBeenCalledWith(false)
  })
  it('en una fila flex el aviso va después de la fila, y los radios comparten uno', async () => {
    const f = montar(
      '<div style="display:flex"><span>$</span><input required></div><input type="radio" name="r" required><input type="radio" name="r">',
    )
    quitar = validation({ lang: 'es' })
    const [monto, r1, r2] = f.querySelectorAll('input')
    await invalidar(monto, r1, r2)
    expect(f.querySelector('div + [data-nexus-validation]')).toBeTruthy()
    expect(avisos()).toHaveLength(2)
  })
})
