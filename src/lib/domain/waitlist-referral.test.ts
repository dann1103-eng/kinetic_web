import { describe, expect, it } from 'vitest'
import {
  formatReferral,
  referralDetailPrompt,
  referralDetailToSave,
} from './waitlist-referral'

describe('referralDetailToSave', () => {
  it('guarda el nombre del colegio (antes solo se guardaba con «Otro»)', () => {
    expect(referralDetailToSave('colegio', 'Colegio Salesiano')).toBe('Colegio Salesiano')
  })

  it('guarda el detalle con cualquier canal', () => {
    expect(referralDetailToSave('medico', 'Dra. Escobar')).toBe('Dra. Escobar')
    expect(referralDetailToSave('otro', 'Feria de salud')).toBe('Feria de salud')
    expect(referralDetailToSave('amigo_familiar', 'Familia Zelaya')).toBe('Familia Zelaya')
  })

  it('recorta espacios y trata el vacío como nada', () => {
    expect(referralDetailToSave('colegio', '  Liceo  ')).toBe('Liceo')
    expect(referralDetailToSave('colegio', '   ')).toBeNull()
    expect(referralDetailToSave('colegio', '')).toBeNull()
    expect(referralDetailToSave('colegio', null)).toBeNull()
    expect(referralDetailToSave('colegio', undefined)).toBeNull()
  })

  it('sin canal no guarda nada (texto suelto de un canal que se des-eligió)', () => {
    expect(referralDetailToSave(null, 'Colegio Salesiano')).toBeNull()
    expect(referralDetailToSave(undefined, 'Colegio Salesiano')).toBeNull()
  })
})

describe('formatReferral', () => {
  it('canal + detalle', () => {
    expect(formatReferral('colegio', 'Colegio Salesiano')).toBe('Colegio (Colegio Salesiano)')
  })

  it('canal solo, con o sin detalle en blanco', () => {
    expect(formatReferral('colegio', null)).toBe('Colegio')
    expect(formatReferral('colegio', '  ')).toBe('Colegio')
    expect(formatReferral('redes_sociales', undefined)).toBe('Redes Sociales')
  })

  it('sin canal, null', () => {
    expect(formatReferral(null, 'Colegio Salesiano')).toBeNull()
    expect(formatReferral(undefined, null)).toBeNull()
  })
})

describe('referralDetailPrompt', () => {
  it('pregunta por el colegio cuando el canal es colegio', () => {
    expect(referralDetailPrompt('colegio')).toEqual({
      label: '¿Cuál colegio? (opcional)',
      placeholder: 'Nombre del colegio',
    })
  })

  it('pregunta por el médico cuando el canal es médico', () => {
    expect(referralDetailPrompt('medico').placeholder).toBe('Nombre del médico')
  })

  it('«Otro» pide especificar; el resto, un detalle opcional', () => {
    expect(referralDetailPrompt('otro').label).toBe('Especificá (Otro)')
    expect(referralDetailPrompt('amigo_familiar').label).toBe('Detalle del referente (opcional)')
    expect(referralDetailPrompt('').label).toBe('Detalle del referente (opcional)')
  })
})
