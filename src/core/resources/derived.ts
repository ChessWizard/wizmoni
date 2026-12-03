import type { ApiDerived } from '../apis/derive';
import type { EndpointDerived } from '../endpoints/derive';
import type { NatsDerived } from '../nats/derive';
import type { RedisDerived } from '../redis/derive';
import type { WorkerDerived } from '../workers/derive';

/** What a collection of any kind of resource derives; `kind` tells them apart. */
export type ResourceDerived = NatsDerived | RedisDerived | WorkerDerived | ApiDerived | EndpointDerived;
