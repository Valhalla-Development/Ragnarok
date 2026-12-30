// Exercise the real worker protocol with a local gateway-ready event.
import { Client, Events } from 'discord.js';
import mongoose from 'mongoose';

mongoose.connect = () => Promise.resolve(mongoose);
Client.prototype.login = function () {
    if (this.options.shardCount !== 4 || String(this.options.shards) !== '2,3') {
        throw new Error('Worker did not receive its assigned shards');
    }
    this.emit(Events.ClientReady, this);
    return Promise.resolve('test-token');
};
await import('../src/Main.js');
