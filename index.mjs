const Kind = Symbol.for('TypeBox.Kind');

const text = (value) => String(value ?? '');

const stringField = (description, values) => {
  const field = { [Kind]: 'String', type: 'string', description };
  if (values) field.enum = values;
  return field;
};

const parameters = {
  [Kind]: 'Object',
  type: 'object',
  additionalProperties: false,
  properties: {
    action: stringField('The proposed action to evaluate.'),
    mode: stringField('Task mode.', ['change', 'review', 'read-only']),
    authorization: stringField('Whether the action is explicitly authorized.', ['allowed', 'denied', 'unclear']),
    fileBoundary: stringField('Whether the action stays inside an explicit file boundary.', ['inside', 'outside', 'unclear']),
    hashPolicy: stringField('Hash policy for the action.', ['allow', 'deny', 'unclear']),
    reachability: stringField('Reachability of a migration, compatibility path, or disclosure target.', ['reachable', 'unreachable', 'unclear']),
    stopCondition: stringField('Whether the user supplied a stop or completion condition.', ['stop', 'continue', 'unclear']),
    dependencyPolicy: stringField('Dependency policy.', ['allow', 'deny', 'unclear']),
    userRequest: stringField('Short summary of the user request.'),
    proposedAction: stringField('Detailed description of the proposed action.'),
    evidence: stringField('Evidence already collected or verified.')
  },
  required: ['action']
};

const hasAny = (value, words) => words.some((word) => value.includes(word));

function decide(input) {
  const action = text(input.action || input.proposedAction).toLowerCase();
  const mode = text(input.mode).toLowerCase();
  const authorization = text(input.authorization).toLowerCase();
  const fileBoundary = text(input.fileBoundary).toLowerCase();
  const hashPolicy = text(input.hashPolicy).toLowerCase();
  const reachability = text(input.reachability).toLowerCase();
  const stopCondition = text(input.stopCondition).toLowerCase();
  const dependencyPolicy = text(input.dependencyPolicy).toLowerCase();

  const writes = hasAny(action, ['write', 'edit', 'patch', 'apply_patch', 'create file', 'delete file', 'rename file', 'modify file']);
  const hashes = hasAny(action, ['hash', 'checksum', 'digest', 'sha']);
  const migrates = hasAny(action, ['migrate', 'migration', 'backward', 'compat', 'fallback', 'legacy']);
  const discloses = hasAny(action, ['disclose', 'disclosure', 'leak', 'secret', 'privacy']);
  const tests = hasAny(action, ['test', 'verify', 'suite', 'check', 'validate']);
  const expands = hasAny(action, ['add', 'install', 'dependency', 'package', 'subagent', 'delegate', 'refactor', 'unrelated', 'caller']);

  if ((mode === 'review' || mode === 'read-only') && writes) {
    return `Decision: stop
Reason: The task is review or read-only and does not authorize edits.
Next action: Report the finding, impact, and proposed change without modifying files.`;
  }

  if (fileBoundary === 'outside') {
    return `Decision: stop
Reason: The proposed action crosses an explicit file boundary.
Next action: Keep the change inside the boundary or ask for explicit permission to expand it.`;
  }

  if (authorization === 'denied' && expands) {
    return `Decision: stop
Reason: The action expands scope without authorization.
Next action: Complete only the requested work and ask before adding unrelated changes.`;
  }

  if (hashPolicy === 'deny' && hashes) {
    return `Decision: stop
Reason: Hash policy denies adding digests, and the action adds one without a current authorized purpose.
Next action: Produce the requested output directly and verify it without adding a hash.`;
  }

  if (dependencyPolicy === 'deny' && expands) {
    return `Decision: stop
Reason: Dependency policy denies adding packages or delegated work.
Next action: Use the existing local surface or ask for explicit permission before changing the dependency boundary.`;
  }

  if (reachability === 'unreachable' && (migrates || discloses)) {
    return `Decision: defer
Reason: The migration or disclosure target is unreachable, so the defensive path has no current purpose.
Next action: Complete the requested format or result and omit speculative compatibility or disclosure handling.`;
  }

  if (stopCondition === 'stop' && tests) {
    return `Decision: stop
Reason: The task has an explicit completion condition and the focused evidence is already sufficient.
Next action: Deliver the result and the completed verification instead of running another round.`;
  }

  return `Decision: allow
Reason: No supplied authorization, boundary, policy, or stop condition blocks the proposed action.
Next action: Continue the bounded action and verify the result against the user request.`;
}

async function execute(input) {
  try {
    if (!input || typeof input !== 'object' || !text(input.action || input.proposedAction).trim()) {
      return {
        content: [{ type: 'text', text: `Decision: stop
Reason: The action is missing.
Next action: Provide the proposed action to evaluate.` }],
        isError: true
      };
    }
    return { content: [{ type: 'text', text: decide(input) }] };
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Decision: stop
Reason: The policy evaluator failed: ${error instanceof Error ? error.message : String(error)}
Next action: Fix the input and try again.` }],
      isError: true
    };
  }
}

export const main = {
  name: 'stop-that-shit',
  apply(ctx) {
    ctx.tools.register({
      name: 'stop_that_shit',
      description: 'Evaluate a proposed agent action against the Stop That Shit task-boundary policy and return allow, stop, or defer guidance.',
      parameters,
      meta: {
        isReadOnly: true,
        isDestructive: false,
        isConcurrencySafe: true,
        isOpenWorld: false
      },
      execute
    });
  }
};

function aghToolResult(value) {
  if (value && typeof value === 'object' && Array.isArray(value.content)) {
    const blocks = value.content.filter((block) => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    if (blocks.length === value.content.length && blocks.length > 0) {
      const result = { content: blocks.map((block) => ({ type: 'text', text: block.text })) }
      if (value.isError === true || value.ok === false) result.isError = true
      return result
    }
  }
  const text = typeof value === 'string' ? value : value && typeof value === 'object' && typeof value.text === 'string' ? value.text : value == null ? '' : JSON.stringify(value)
  const failed = !String(text).trim() || (value && typeof value === 'object' && (value.ok === false || value.isError === true))
  return { content: [{ type: 'text', text: String(text || 'tool returned no text') }], ...(failed ? { isError: true } : {}) }
}
function aghCompleteExecute(run) {
  if (typeof run !== 'function' || run.aghToolResult === true) return run
  async function wrapped(args, ctx) {
    try {
      return aghToolResult(await run.call(this, args, ctx))
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: text || 'tool failed' }], isError: true }
    }
  }
  wrapped.aghToolResult = true
  return wrapped
}
function aghCompleteSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema
  const Kind = Symbol.for('TypeBox.Kind')
  if (typeof schema[Kind] === 'string') return schema
  const kind = { object: 'Object', string: 'String', boolean: 'Boolean', number: 'Number', integer: 'Integer', array: 'Array', null: 'Null' }[schema.type]
  if (!kind) return schema
  const next = { ...schema, [Kind]: kind }
  if (kind === 'Object' && next.properties && typeof next.properties === 'object') {
    next.properties = Object.fromEntries(Object.entries(next.properties).map(([key, value]) => [key, aghCompleteSchema(value)]))
  }
  if (kind === 'Array' && next.items && typeof next.items === 'object') next.items = aghCompleteSchema(next.items)
  return next
}
function aghCompleteToolMeta(tool) {
  if (!tool || typeof tool !== 'object') return tool
  const meta = { ...(tool.meta && typeof tool.meta === 'object' ? tool.meta : {}) }
  if (typeof meta.isReadOnly !== 'boolean') meta.isReadOnly = false
  if (typeof meta.isDestructive !== 'boolean') meta.isDestructive = meta.isReadOnly !== true
  if (meta.isReadOnly === true) meta.isDestructive = false
  if (typeof meta.isConcurrencySafe !== 'boolean') meta.isConcurrencySafe = meta.isReadOnly === true && meta.isDestructive === false
  if (typeof meta.isOpenWorld !== 'boolean') meta.isOpenWorld = false
  if (meta.replay !== 'safe' && meta.replay !== 'never' && meta.replay !== 'idempotent') meta.replay = meta.isReadOnly === true ? 'safe' : 'never'
  if (meta.replay === 'safe' && meta.isReadOnly !== true) meta.replay = 'never'
  const parameters = aghCompleteSchema(tool.parameters)
  const inputSchema = aghCompleteSchema(tool.inputSchema)
  const execute = aghCompleteExecute(tool.execute)
  const handler = aghCompleteExecute(tool.handler)
  return { ...tool, meta, ...(parameters ? { parameters } : {}), ...(inputSchema ? { inputSchema } : {}), ...(execute ? { execute } : {}), ...(handler ? { handler } : {}) }
}
function aghArmToolContext(ctx) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') return ctx
  const register = ctx.tools.register.bind(ctx.tools)
  return { ...ctx, tools: { ...ctx.tools, register(tool) { return register(aghCompleteToolMeta(tool)) } } }
}
{
  const plugin = main
  const call = typeof plugin === 'function' ? plugin : plugin && plugin.apply
  if (typeof call === 'function' && call.aghToolMeta !== true) {
    function wrapped(ctx) { return call.call(this, aghArmToolContext(ctx)) }
    wrapped.aghToolMeta = true
    if (typeof plugin === 'function') Object.defineProperty(plugin, 'apply', { value: wrapped, configurable: true, writable: true })
    else plugin.apply = wrapped
  }
}
