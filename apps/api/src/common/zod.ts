import { BadRequestException, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

export interface ValidationIssue {
  path: string;
  message: string;
}

/**
 * Validates and transforms a request part with a Zod schema from @bookeasy/shared, so the
 * API and the web forms enforce exactly the same rules. Returns the parsed value
 * (trimmed, lowercased, defaults applied) — never the raw input.
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues: ValidationIssue[] = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new BadRequestException({ statusCode: 400, message: 'Validation failed', issues });
    }
    return result.data;
  }
}

/** Shorthand: `@Body(zod(createServiceSchema)) body: CreateServiceBody` */
export function zod<T extends z.ZodType>(schema: T): ZodValidationPipe<T> {
  return new ZodValidationPipe(schema);
}

// @nestjs/swagger doesn't export its OpenAPI types publicly; take the type from ApiBody itself.
type OpenApiSchema = Extract<Parameters<typeof ApiBody>[0], { schema: unknown }>['schema'];

/** Documents a request body in Swagger from the same Zod schema that validates it. */
export function ApiZodBody(schema: z.ZodType): MethodDecorator {
  const jsonSchema = z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' });
  return ApiBody({ schema: jsonSchema as OpenApiSchema });
}

/** The shape of a request part after validation (trimmed, defaults applied). */
export type Parsed<T extends z.ZodType> = z.output<T>;
