/**
 * Prove the realpath-dedup theory: pack the stage with the same code the
 * deployer uses, then inspect which paths made it into the tar.
 */
import { packStage } from '/home/z/my-project/skills/site-deploy/scripts/stage.mjs'
import { writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const stage = '/home/z/my-project/.zcode-site/stage'
const packed = await packStage(stage, { cwd: '/home/z/my-project' })

if (packed.error || packed.problems) {
  console.log('PACK FAILED:', packed.error, packed.problems)
  process.exit(1)
}

writeFileSync('/tmp/stage-pack.tar.gz', packed.body)
console.log(`packed: ${packed.result.files} files, ${Math.round(packed.result.packageBytes / 1e6)} MB`)

const list = execSync('tar tzf /tmp/stage-pack.tar.gz', { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n')
const prismaEntries = list.filter((l) => l.includes('@prisma/client'))
const underHashed = prismaEntries.filter((l) => l.includes('client-2c3a283f134fdcb6'))
const underReal = prismaEntries.filter((l) => l.startsWith('node_modules/@prisma/client/'))
const awsEntries = list.filter((l) => l.includes('client-s3'))
const awsHashed = awsEntries.filter((l) => l.includes('client-s3-'))
const awsReal = awsEntries.filter((l) => l.startsWith('node_modules/@aws-sdk/client-s3/'))

console.log(`@prisma/client entries: ${prismaEntries.length}`)
console.log(`  under .next/node_modules/@prisma/client-<hash>/: ${underHashed.length}`)
console.log(`  under node_modules/@prisma/client/: ${underReal.length}`)
console.log(`  library.js via real path: ${underReal.filter((l) => l.endsWith('runtime/library.js')).length}`)
console.log(`  library.js via hash path: ${underHashed.filter((l) => l.endsWith('runtime/library.js')).length}`)
console.log(`@aws-sdk/client-s3 entries: ${awsEntries.length}`)
console.log(`  hashed: ${awsHashed.length} | real: ${awsReal.length}`)
