import { randomBytes, scryptSync } from 'node:crypto'

if (!process.stdin.isTTY) {
  console.error('Run this command in an interactive terminal.')
  process.exit(1)
}

process.stdout.write('Owner password (12–256 characters, hidden): ')
process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
let password = ''
process.stdin.on('data', (chunk) => {
  for (const character of chunk) {
    if (character === '\u0003') process.exit(130)
    if (character === '\r' || character === '\n') {
      process.stdin.setRawMode(false)
      process.stdin.pause()
      console.log()
      if (password.length < 12 || password.length > 256) {
        console.error('Use 12–256 characters and run this command again.')
        process.exitCode = 1
        return
      }
      const salt = randomBytes(16)
      const key = scryptSync(password, salt, 64)
      console.log('OWNER_PASSWORD_HASH=scrypt:' + salt.toString('hex') + ':' + key.toString('hex'))
      return
    }
    if (character === '\u007f' || character === '\b') password = Array.from(password).slice(0, -1).join('')
    else if (character >= ' ') password += character
  }
})
