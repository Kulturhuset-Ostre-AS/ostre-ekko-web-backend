// Skriver ut hva GitHub skal kjøre, som en JSON-liste med én jobb per rad:
//   node mutation/plan.mjs          alt, én jobb per fil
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

const everything = !base || diff('--name-only', '--', 'mutation') !== ''
const jobs = everything
  ? mutate.map((file) => ({ name: file.replace('src/', ''), mutate: file }))
  : [{ name: 'endrede linjer', mutate: changedLines().join(',') }].filter((job) => job.mutate)
console.log(JSON.stringify(jobs))
