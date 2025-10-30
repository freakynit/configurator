import fs from 'fs';
import path from 'path';
import nunjucks from 'nunjucks';
import YAML from 'yaml';

/**
 * configuration options
 */
export interface ConfigOptions {
  /** Path to the base configuration file */
  configFile?: string;
  /** Path to the local configuration file for overrides */
  localConfigFile?: string;
  /** Whether to cache the configuration (default: true) */
  cache?: boolean;
  /** Custom environment variables to use for templating */
  env?: Record<string, string | undefined>;
}

/**
 * Error that is theown when configuration loading fails
 */
export class ConfigError extends Error {
  constructor(message: string, public readonly cause?: Error) {
    super(message);
    this.name = 'ConfigError';
    Object.setPrototypeOf(this, ConfigError.prototype);
  }
}

// cached storage
let configCache: unknown = undefined;

// Configure nunjucks with autoescapeing disabled for YAML
const nunjucksEnv = nunjucks.configure({ autoescape: false });

// add default filter for fallback values
nunjucksEnv.addFilter('default', (value: unknown, defaultValue: unknown) => {
  return value !== undefined && value !== null && value !== '' ? value : defaultValue;
});

/**
 * Loads and parses a YAML configuration file with Nunjucks templating support.
 * Supports merging a local configuration file for environment-specific overrides.
 * 
 * @template T The type of the configuration object
 * @param options Configuration loading options
 * @returns The parsed and merged configuration object
 * @throws {ConfigError} If configuration files cannot be read or parsed
 * 
 * @example
 * ```
 * interface MyConfig {
 *   database: { host: string; port: number };
 *   apiKey: string;
 * }
 * 
 * const config = getConfig<MyConfig>({
 *   configFile: 'config.yaml',
 *   localConfigFile: 'config.local.yaml'
 * });
 * ```
 */
export function getConfig<T = unknown>(options: ConfigOptions = {}): T {
  const {
    configFile = 'config.yaml',
    localConfigFile = 'config.local.yaml',
    cache = true,
    env = process.env
  } = options;

  // Return cached config if caching is enabled andit is available
  if (cache && configCache !== undefined) {
    return configCache as T;
  }

  const configPath = path.resolve(process.cwd(), configFile);
  const localConfigPath = path.resolve(process.cwd(), localConfigFile);

  if (!fs.existsSync(configPath)) {
    throw new ConfigError(`Configuration file not found at ${configPath}`);
  }

  try {
    // Load and render base config
    const baseRaw = fs.readFileSync(configPath, 'utf-8');
    const baseRendered = nunjucks.renderString(baseRaw, env);
    const baseConfig = YAML.parse(baseRendered) as T;

    let finalConfig: T;

    // Load and merge local config if it exists
    if (fs.existsSync(localConfigPath)) {
      try {
        const localRaw = fs.readFileSync(localConfigPath, 'utf-8');
        const localRendered = nunjucks.renderString(localRaw, env);
        const localConfig = YAML.parse(localRendered) as Partial<T>;

        finalConfig = mergeDeep(baseConfig, localConfig) as T;
        console.log('Local configuration overrides applied');
      } catch (error) {
        throw new ConfigError(
          `Failed to load local configuration from ${localConfigPath}`,
          error as Error
        );
      }
    } else {
      finalConfig = baseConfig;
    }

    // Cache the config if caching is enabled
    if (cache) {
      configCache = finalConfig;
    }

    return finalConfig;
  } catch (error) {
    if (error instanceof ConfigError) {
      throw error;
    }
    throw new ConfigError(
      `Failed to load configuration from ${configPath}`,
      error as Error
    );
  }
}

/**
 * Cleafr cached config... this forces reload on next getConfig call
 */
export function clearConfigCache(): void {
  configCache = undefined;
}

/**
 * Check if item is a plain object (not array, null, or other types)
 */
function isObject(item: unknown): item is Record<string, unknown> {
  return item !== null && typeof item === 'object' && !Array.isArray(item);
}

/**
 * Deep merges two objects, with source taking precedence over target
 * 
 * @param target The base object
 * @param source The object to merge into target
 * @returns A new merged object
 */
function mergeDeep<T>(target: T, source: Partial<T>): T {
  const output = { ...target } as Record<string, unknown>;

  if (isObject(target) && isObject(source)) {
    const sourceRecord = source as Record<string, unknown>;
    const targetRecord = target as Record<string, unknown>;
    
    Object.keys(sourceRecord).forEach((key) => {
      const sourceValue = sourceRecord[key];
      const targetValue = targetRecord[key];

      if (isObject(sourceValue)) {
        if (!(key in target)) {
          output[key] = sourceValue;
        } else {
          output[key] = mergeDeep(targetValue, sourceValue);
        }
      } else if (Array.isArray(sourceValue)) {
        // Handle array merging
        if (!(key in target) || !Array.isArray(targetValue)) {
          // If target doesn't have this key or it's not an array, just use source
          output[key] = sourceValue;
        } else {
          // Merge arrays intelligently
          output[key] = mergeArrays(targetValue, sourceValue);
        }
      } else {
        output[key] = sourceValue;
      }
    });
  }

  return output as T;
}

/**
 * Merges two arrays intelligently based on their content types
 * 
 * @param targetArray The base array
 * @param sourceArray The array to merge
 * @returns A new merged array
 */
function mergeArrays<T>(targetArray: T[], sourceArray: T[]): T[] {
  // If arrays contain objects, try to merge them intelligently
  if (sourceArray.length > 0 && isObject(sourceArray[0])) {
    const result = [...targetArray];

    sourceArray.forEach((sourceItem, index) => {
      if (index < result.length && isObject(result[index]) && isObject(sourceItem)) {
        // Merge objects at the same index
        result[index] = mergeDeep(result[index], sourceItem) as T;
      } else {
        // Append or replace items
        result[index] = sourceItem;
      }
    });

    return result;
  }

  // For primitive arrays, just replace
  return sourceArray;
}

// Default export for convenience
export default getConfig;
