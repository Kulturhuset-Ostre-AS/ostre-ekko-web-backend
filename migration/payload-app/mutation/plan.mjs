// Skriver ut hva GitHub skal kjøre, som en JSON-liste med jobber:
//   node mutation/plan.mjs          alt, én jobb per fil (store filer deles i flere)
//   node mutation/plan.mjs <base>   bare linjene som er endret siden <base>
//                                   (alt, hvis selve oppsettet i mutation/ er endret)
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const { mutate } = JSON.parse(readFileSync(new URL('./stryker.config.json', import.meta.url), 'utf8'))
const base = process.argv[2]
const diff = (...args) =>
  execFileSync('git', ['diff', '--relative', '--diff-filter=d', `${base}...HEAD`, ...args], { encoding: 'utf8' })

function changedLines() {
  const ranges = []
  let file
  for (const line of diff('--unified=0', '--', ...mutate).split('\n')) {
    if (line.startsWith('+++ b/')) file = line.slice('+++ b/'.length)
    const [, start, count = 1] = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(line) ?? []
    if (start && Number(count) > 0) ranges.push(`${file}:${start}-${Number(start) + Number(count) - 1}`)
  }
  return ranges
}

/** Deler store filer mellom to setninger på ytterste nivå, så ingen mutant faller mellom to jobber. */
function parts(file) {
  const lines = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n')
  const starts = [1]
  lines.forEach((line, i) => {
    if (i + 1 - starts.at(-1) >= 150 && lines.length - i >= 50 && /^(export|const|function|async|class) /.test(line)) starts.push(i + 1)
  })
  const name = file.replace('src/', '')
  if (starts.length === 1) return [{ name, mutate: file }]
  return starts.map((start, i) => {
    const range = `${start}-${(starts[i + 1] ?? lines.length + 1) - 1}`
    return { name: `${name}:${range}`, mutate: `${file}:${range}` }
  })
}

const everything = !base || diff('--name-only', '--', 'mutation') !== ''
const jobs = everything
  ? mutate.flatMap(parts)
  : [{ name: 'endrede linjer', mutate: changedLines().join(',') }].filter((job) => job.mutate)
console.log(JSON.stringify(jobs))
