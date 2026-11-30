/**
 * Minimal Kiwi binary reader & closure-based decoder (MIT, adapted from kiwi-schema)
 * with zero `eval` or `new Function` so it runs cleanly under Chrome MV3 CSP.
 */

const int32 = new Int32Array(1);
const float32 = new Float32Array(int32.buffer);

export class ByteBuffer {
  constructor(data) {
    if (data && !(data instanceof Uint8Array)) {
      throw new Error('Must initialize a ByteBuffer with a Uint8Array');
    }
    this._data = data || new Uint8Array(256);
    this._index = 0;
    this.length = data ? data.length : 0;
  }

  readByte() {
    if (this._index + 1 > this._data.length) {
      throw new Error('Index out of bounds');
    }
    return this._data[this._index++];
  }

  readByteArray() {
    const length = this.readVarUint();
    const start = this._index;
    const end = start + length;
    if (end > this._data.length) {
      throw new Error('Read array out of bounds');
    }
    this._index = end;
    const result = new Uint8Array(length);
    result.set(this._data.subarray(start, end));
    return result;
  }

  readVarFloat() {
    const index = this._index;
    const data = this._data;
    const length = data.length;
    if (index + 1 > length) throw new Error('Index out of bounds');
    const first = data[index];
    if (first === 0) {
      this._index = index + 1;
      return 0;
    }
    if (index + 4 > length) throw new Error('Index out of bounds');
    let bits = first | (data[index + 1] << 8) | (data[index + 2] << 16) | (data[index + 3] << 24);
    this._index = index + 4;
    bits = (bits << 23) | (bits >>> 9);
    int32[0] = bits;
    return float32[0];
  }

  readVarUint() {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = this.readByte();
      value |= (byte & 127) << shift;
      shift += 7;
    } while ((byte & 128) && shift < 35);
    return value >>> 0;
  }

  readVarInt() {
    const value = this.readVarUint() | 0;
    return (value & 1) ? ~(value >>> 1) : (value >>> 1);
  }

  readVarUint64() {
    let value = 0n;
    let shift = 0n;
    let byte;
    while (((byte = this.readByte()) & 128) && shift < 56n) {
      value |= BigInt(byte & 127) << shift;
      shift += 7n;
    }
    value |= BigInt(byte) << shift;
    return value;
  }

  readVarInt64() {
    const value = this.readVarUint64();
    const sign = value & 1n;
    const shifted = value >> 1n;
    return sign ? ~shifted : shifted;
  }

  readString() {
    let result = '';
    while (true) {
      let codePoint;
      const a = this.readByte();
      if (a < 192) {
        codePoint = a;
      } else {
        const b = this.readByte();
        if (a < 224) {
          codePoint = ((a & 31) << 6) | (b & 63);
        } else {
          const c = this.readByte();
          if (a < 240) {
            codePoint = ((a & 15) << 12) | ((b & 63) << 6) | (c & 63);
          } else {
            const d = this.readByte();
            codePoint = ((a & 7) << 18) | ((b & 63) << 12) | ((c & 63) << 6) | (d & 63);
          }
        }
      }
      if (codePoint === 0) break;
      if (codePoint < 65536) {
        result += String.fromCharCode(codePoint);
      } else {
        codePoint -= 65536;
        result += String.fromCharCode((codePoint >> 10) + 55296, (codePoint & 1023) + 56320);
      }
    }
    return result;
  }
}

const PRIMITIVE_TYPES = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
const KINDS = ['ENUM', 'STRUCT', 'MESSAGE'];

export function decodeBinarySchema(buffer) {
  const bb = buffer instanceof ByteBuffer ? buffer : new ByteBuffer(buffer);
  const definitionCount = bb.readVarUint();
  if (definitionCount > 10000) {
    throw new Error(`Invalid schema definition count: ${definitionCount}`);
  }
  const definitions = [];
  for (let i = 0; i < definitionCount; i += 1) {
    const definitionName = bb.readString();
    const kindByte = bb.readByte();
    const kind = KINDS[kindByte];
    if (!kind) throw new Error(`Invalid definition kind ${kindByte}`);
    const fieldCount = bb.readVarUint();
    if (fieldCount > 10000) {
      throw new Error(`Invalid field count: ${fieldCount}`);
    }
    const fields = [];
    for (let j = 0; j < fieldCount; j += 1) {
      const fieldName = bb.readString();
      const type = bb.readVarInt();
      const isArray = !!(bb.readByte() & 1);
      const value = bb.readVarUint();
      fields.push({
        name: fieldName,
        type: kind === 'ENUM' ? null : type,
        isArray,
        isDeprecated: false,
        value,
      });
    }
    definitions.push({ name: definitionName, kind, fields });
  }

  for (let i = 0; i < definitionCount; i += 1) {
    const fields = definitions[i].fields;
    for (let j = 0; j < fields.length; j += 1) {
      const field = fields[j];
      const type = field.type;
      if (type !== null && type < 0) {
        if (~type >= PRIMITIVE_TYPES.length) {
          throw new Error(`Invalid type ${type}`);
        }
        field.type = PRIMITIVE_TYPES[~type];
      } else {
        if (type !== null && type >= definitions.length) {
          throw new Error(`Invalid type ${type}`);
        }
        field.type = type === null ? null : definitions[type].name;
      }
    }
  }

  return { package: null, definitions };
}

/**
 * Compile a decoded Kiwi schema into decode* methods using closures (no eval).
 */
export function compileSchemaNoEval(schema) {
  const result = { ByteBuffer };
  const definitions = Object.create(null);

  for (const def of schema.definitions || []) {
    definitions[def.name] = def;
  }

  const readSingleValue = (fieldType, bb) => {
    switch (fieldType) {
      case 'bool': return !!bb.readByte();
      case 'byte': return bb.readByte();
      case 'int': return bb.readVarInt();
      case 'uint': return bb.readVarUint();
      case 'float': return bb.readVarFloat();
      case 'string': return bb.readString();
      case 'int64': return bb.readVarInt64();
      case 'uint64': return bb.readVarUint64();
      default: {
        const targetDef = definitions[fieldType];
        if (!targetDef) throw new Error(`Invalid type ${fieldType}`);
        if (targetDef.kind === 'ENUM') {
          const id = bb.readVarUint();
          return result[targetDef.name][id];
        }
        return result[`decode${targetDef.name}`](bb);
      }
    }
  };

  const readFieldValue = (field, bb) => {
    if (!field.isArray) {
      return readSingleValue(field.type, bb);
    }
    if (field.type === 'byte') {
      return bb.readByteArray();
    }
    const length = bb.readVarUint();
    const values = new Array(length);
    for (let i = 0; i < length; i += 1) {
      values[i] = readSingleValue(field.type, bb);
    }
    return values;
  };

  for (const def of schema.definitions || []) {
    if (def.kind === 'ENUM') {
      const enumMap = Object.create(null);
      for (const field of def.fields) {
        enumMap[field.name] = field.value;
        enumMap[field.value] = field.name;
      }
      result[def.name] = enumMap;
      continue;
    }

    if (def.kind === 'STRUCT') {
      result[`decode${def.name}`] = (input) => {
        const bb = input instanceof ByteBuffer ? input : new ByteBuffer(input);
        const obj = {};
        for (const field of def.fields) {
          if (field.isDeprecated) {
            readFieldValue(field, bb);
          } else {
            obj[field.name] = readFieldValue(field, bb);
          }
        }
        return obj;
      };
      continue;
    }

    if (def.kind === 'MESSAGE') {
      const fieldsById = new Map();
      for (const field of def.fields) {
        fieldsById.set(field.value, field);
      }
      result[`decode${def.name}`] = (input) => {
        const bb = input instanceof ByteBuffer ? input : new ByteBuffer(input);
        const obj = {};
        while (true) {
          const fieldId = bb.readVarUint();
          if (fieldId === 0) return obj;
          const field = fieldsById.get(fieldId);
          if (!field) {
            throw new Error(`Attempted to parse invalid message field ${fieldId} on ${def.name}`);
          }
          if (field.isDeprecated) {
            readFieldValue(field, bb);
          } else {
            obj[field.name] = readFieldValue(field, bb);
          }
        }
      };
    }
  }

  return result;
}
