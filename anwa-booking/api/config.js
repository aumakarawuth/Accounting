import { shopConfig } from '../lib/config.js';
import { bangkokDate } from '../lib/time.js';
import { handle } from '../lib/http.js';

export default handle(async () => ({ ...shopConfig(), today: bangkokDate(), now: Date.now() }));
