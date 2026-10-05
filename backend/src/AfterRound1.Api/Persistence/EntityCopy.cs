using System.Collections.Concurrent;
using System.Reflection;

namespace AfterRound1.Api.Persistence;

/// <summary>Snapshots of cached mutable entities, so a rolled-back transaction can put the cached object back exactly as it was.</summary>
public static class EntityCopy
{
    private static readonly MethodInfo Clone = typeof(object).GetMethod("MemberwiseClone", BindingFlags.Instance | BindingFlags.NonPublic)!;
    private static readonly ConcurrentDictionary<Type, PropertyInfo[]> Writable = new();

    public static T Snapshot<T>(T entity) where T : class => (T)Clone.Invoke(entity, null)!;

    /// <summary>Copies every settable property (init-only included) from <paramref name="source"/> onto <paramref name="target"/>.</summary>
    public static void CopyInto<T>(T source, T target) where T : class
    {
        foreach (var p in Writable.GetOrAdd(typeof(T), t => t.GetProperties(BindingFlags.Instance | BindingFlags.Public).Where(p => p.CanWrite && p.GetIndexParameters().Length == 0).ToArray()))
        {
            p.SetValue(target, p.GetValue(source));
        }
    }
}
