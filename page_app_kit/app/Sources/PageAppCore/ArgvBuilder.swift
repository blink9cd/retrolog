/// The argv a backend action runs with: the template with `{python}` replaced by the baked
/// interpreter and `{request}` by this run's request file, each as one whole element.
///
/// Nothing is joined, quoted, or split: the live layer hands the array to `posix_spawn`
/// directly, never to a shell, so a path holding spaces or shell metacharacters stays one
/// argument and means only itself. ``ActionSpec`` refuses a template where a placeholder is
/// not a whole element, so no element is ever partly substituted.
public func buildArgv(_ spec: ActionSpec, python: String, requestPath: String) -> [String] {
  spec.command.map { element in
    switch element {
    case ActionSpec.pythonToken: python
    case ActionSpec.requestToken: requestPath
    default: element
    }
  }
}
