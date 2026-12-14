import { localHandles } from '@peblish/core/identity/handles';
import { software } from '@peblish/federation/http';
import { type } from 'arktype';
import { openApiDocument } from '../openapi.ts';
import { defineOperation } from '../operation.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/openapi.json',
  scope: 'none',
  summary: 'This document: the OpenAPI 3.1 description of every operation.',
  response: type('object'),
  handle: async ({ operations }) => openApiDocument(operations, { origin: (await localHandles()).origin, version: software.version }),
});
