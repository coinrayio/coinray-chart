import { describe, it, expect } from 'vitest'
import { getDefaultStyles } from '../common/Styles'
import { lastPriceLabelColor, lastPriceRowTextColor } from '../view/CandleLastPriceLabelView'

describe('lastPriceLabelColor', () => {
  const line = { upColor: 'green', downColor: 'red', noChangeColor: 'grey' }

  it('takes the line colour by default', () => {
    const last = getDefaultStyles().candle.priceMark.last
    expect(lastPriceLabelColor(last, 2, 1)).toBe(last.upColor)
    expect(lastPriceLabelColor(last, 1, 2)).toBe(last.downColor)
    expect(lastPriceLabelColor(last, 1, 1)).toBe(last.noChangeColor)
  })

  it('takes the label its own colour per direction once set', () => {
    const styles = { ...line, labelUpColor: 'blue', labelDownColor: '', labelNoChangeColor: 'black' }
    expect(lastPriceLabelColor(styles, 2, 1)).toBe('blue')
    expect(lastPriceLabelColor(styles, 1, 2)).toBe('red')
    expect(lastPriceLabelColor(styles, 1, 1)).toBe('black')
  })

  it('reads styles saved before the label had its own colours', () => {
    expect(lastPriceLabelColor(line, 2, 1)).toBe('green')
  })
})

describe('lastPriceRowTextColor', () => {
  it('gives an auto row (the countdown) the price label text colour', () => {
    expect(lastPriceRowTextColor('auto', '#000000')).toBe('#000000')
    expect(lastPriceRowTextColor('auto', 'auto')).toBe('auto')
    expect(lastPriceRowTextColor('#ffffff', '#000000')).toBe('#ffffff')
  })
})
