// Checks that commit messages follow Conventional Commits
// (https://www.conventionalcommits.org): a first line like
//
//     fix(remote): keep the queue in order after a reconnect
//     feat!: store songs in the system Music folder
//
//   node scripts/check-commit-message.mjs --range A..B    every commit from A (not included) to B
//   node scripts/check-commit-message.mjs --title "…"     one line, such as a pull request's title
//                                                         (it becomes the commit message when the
//                                                         request is squashed)
//   node scripts/check-commit-message.mjs <file>          a message saved in a file
//
// CI runs the first two on every push and pull request.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

/** What a change is. The first word of every commit message. */
const TYPES = {
  feat: 'something new for the people using the app',
  fix: 'something that was wrong, put right',
  docs: 'the README and other writing',
  style: 'formatting only: no change in what the code does',
  refactor: 'the code rearranged, behaving the same',
  perf: 'the same thing, faster or lighter',
  test: 'tests added or changed',
  build: 'packaging, dependencies, the build',
  ci: 'the GitHub workflows',
  chore: 'housekeeping that fits nowhere else',
  revert: 'an earlier commit undone',
}
const MAX_LENGTH = 100
const HEADER = new RegExp(`^(${Object.keys(TYPES).join('|')})(\\([a-z0-9][a-z0-9/-]*\\))?!?: \\S.*$`)
// Messages git or GitHub write themselves.
const WRITTEN_FOR_YOU = /^(Merge |Revert "|fixup! |squash! |amend! |Initial commit$)/

/** Why the first line of a commit message is not acceptable, or null if it is. */
function problemWith(header) {
  if (WRITTEN_FOR_YOU.test(header)) return null
  if (!HEADER.test(header)) {
    if (/^[A-Za-z]+(\(.*\))?!?:\S/.test(header)) return 'put a space after the colon'
    if (/^[A-Z][A-Za-z]*(\(.*\))?!?: /.test(header)) return 'the type is written in lower case'
    if (/^[a-z]+(\(.*\))?!?: /.test(header)) return `"${header.split(/[(!:]/)[0]}" is not one of the types`
    return 'it does not start with a type and a colon'
  }
  if (header.length > MAX_LENGTH) return `the first line is ${header.length} characters; keep it to ${MAX_LENGTH} and put the rest in the body`
  return null
}

function explain() {
  const width = Math.max(...Object.keys(TYPES).map((type) => type.length))
  return [
    'Commit messages here follow Conventional Commits:',
    '',
    '    type(optional scope): what changed',
    '',
    ...Object.entries(TYPES).map(([type, meaning]) => `    ${type.padEnd(width)}  ${meaning}`),
    '',
    'Add "!" before the colon for a change that breaks something people rely on.',
    'Examples:  fix(remote): keep the queue in order after a reconnect',
    '           feat: sing in any key',
  ].join('\n')
}

function main(args) {
  /** @type {Array<{ where: string, header: string }>} */
  let messages
  if (args[0] === '--title') messages = [{ where: 'title', header: args[1] ?? '' }]
  else if (args[0] === '--range') {
    const log = (...range) => execFileSync('git', ['log', '--format=%h%x09%s', ...range], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    let listed
    try {
      listed = log(args[1])
    } catch {
      // The start of the range is not in this history (a first push, or a rewritten branch): check the newest commit.
      listed = log('-1', args[1].split('..').pop())
    }
    messages = listed
      .split('\n')
      .filter(Boolean)
      .map((line) => ({ where: line.split('\t')[0], header: line.split('\t').slice(1).join('\t') }))
  } else if (args[0]) {
    // Lines starting with # are git's own notes, not part of the message.
    const header = fs.readFileSync(args[0], 'utf8').split('\n').find((line) => line.trim() && !line.startsWith('#')) ?? ''
    messages = [{ where: 'message', header: header.trim() }]
  } else {
    console.error('Give --range A..B, --title "…", or a file holding a message.')
    return 2
  }

  const wrong = messages.map((message) => ({ ...message, problem: problemWith(message.header) })).filter((message) => message.problem)
  if (wrong.length === 0) {
    console.log(`${messages.length} commit message${messages.length === 1 ? '' : 's'} checked: ${messages.length === 1 ? 'it follows' : 'all follow'} the convention.`)
    return 0
  }
  for (const { where, header, problem } of wrong) console.error(`✗ ${where}: "${header}"\n  ${problem}`)
  console.error(`\n${explain()}`)
  return 1
}

process.exit(main(process.argv.slice(2)))
