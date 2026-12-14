import { describe, expect, it } from 'vitest'
import { ratingBand, ratingChanges, symptomLabel } from './timeline'

describe('timeline checks', () => {
  it('maps rating boundaries to the correct colour band', () => {
    expect(ratingBand(0)).toBe('green')
    expect(ratingBand(3)).toBe('green')
    expect(ratingBand(4)).toBe('amber')
    expect(ratingBand(7)).toBe('amber')
    expect(ratingBand(8)).toBe('red')
    expect(ratingBand(10)).toBe('red')
  })

  it('labels known and unknown symptoms', () => {
    expect(symptomLabel('pain')).toBe('Pain')
    expect(symptomLabel('test')).toBe('Test')
  })

  it('marks a symptom as new if there is no previous entry', () => {
    const [change] = ratingChanges({ ratings: { pain: 5 } })
    expect(change.isNew).toBe(true)
    expect(change.delta).toBeNull()
  })
})
