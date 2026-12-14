import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const key = () => randomBytes(32).toString('base64url');
try {
  writeFileSync('.env','PUBLISHER_KEY='+key()+'\nREVIEWER_KEY='+key()+'\n',{flag:'wx',mode:0o600});
  console.log('Created .env. Keep the two keys private and separate.');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.error('Refusing to overwrite .env.');
  process.exitCode = 1;
}
