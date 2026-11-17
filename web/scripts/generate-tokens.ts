// Writes the generated parts of src/ui/tokens.css: the default color roles
// (from the same code as the runtime theming) and the spring easings.
// Run with: npm run tokens

import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// material-color-utilities imports its own files without ".js", which only
// bundlers resolve. Teach Node the same so the generator runs the real code.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.') && !specifier.endsWith('.js')) return next(`${specifier}.js`, context)
      throw error
    }
  },
})

const { colorRoles, DEFAULT_SEED, rolesToCss } = await import('../src/ui/colorScheme.ts')

const file = new URL('../src/ui/tokens.css', import.meta.url)

function replaceRegion(css: string, name: string, body: string): string {
  const start = `/* <generated:${name}> */`
  const end = `/* </generated:${name}> */`
  const from = css.indexOf(start)
  const to = css.indexOf(end)
  if (from < 0 || to < 0) throw new Error(`markers for ${name} not found`)
  return `${css.slice(0, from + start.length)}\n${body}\n${css.slice(to)}`
}

/**
 * Samples a spring (mass 1) released from 0 towards 1 and returns its
 * settle time and a CSS linear() easing that follows it.
 */
function spring(damping: number, stiffness: number): { ms: number; easing: string } {
  const omega = Math.sqrt(stiffness)
  const position = (t: number): number => {
    if (damping >= 1) return 1 - Math.exp(-omega * t) * (1 + omega * t)
    const damped = omega * Math.sqrt(1 - damping * damping)
    return (
      1 -
      Math.exp(-damping * omega * t) *
        (Math.cos(damped * t) + ((damping * omega) / damped) * Math.sin(damped * t))
    )
  }

  // Settled once it stays within 0.2 % of the target.
  let settle = 0
  for (let t = 0; t < 3; t += 0.001) if (Math.abs(position(t) - 1) > 0.002) settle = t
  const steps = 32
  const points: string[] = []
  for (let i = 0; i <= steps; i++) {
    const value = i === steps ? 1 : position((settle * i) / steps)
    points.push(String(Math.round(value * 1000) / 1000))
  }
  return { ms: Math.round(settle * 1000), easing: `linear(${points.join(', ')})` }
}

// Material 3 Expressive motion scheme: spatial springs bounce a little,
// effects springs do not.
const SPRINGS: [string, number, number][] = [
  ['spatial-fast', 0.6, 800],
  ['spatial-default', 0.8, 380],
  ['spatial-slow', 0.8, 200],
  ['effects-fast', 1, 3800],
  ['effects-default', 1, 1600],
  ['effects-slow', 1, 800],
]

const motion = SPRINGS.map(([name, damping, stiffness]) => {
  const { ms, easing } = spring(damping, stiffness)
  return [
    `  --md-motion-${name}-duration: ${ms}ms;`,
    `  --md-motion-${name}-easing: ${easing};`,
    `  --md-motion-${name}: ${ms}ms var(--md-motion-${name}-easing);`,
  ].join('\n')
}).join('\n')

const light = rolesToCss(colorRoles(DEFAULT_SEED, false))
const dark = rolesToCss(colorRoles(DEFAULT_SEED, true), '    ')

let css = readFileSync(file, 'utf8')
css = replaceRegion(css, 'colors-light', light)
css = replaceRegion(css, 'colors-dark', dark)
css = replaceRegion(css, 'motion', motion)
writeFileSync(file, css)
console.log('tokens.css updated')
