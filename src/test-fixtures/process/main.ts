import { load } from '../../index.ts';

await load({ dir: `${import.meta.dirname}/${process.argv[2]}` });
process.stdout.write('ready\n');
