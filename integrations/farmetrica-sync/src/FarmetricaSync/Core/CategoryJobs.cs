using System;

namespace FarmetricaSync.Core;

/// <summary>Incorporación aditiva de maestros de categorías. Nunca activar fuentes nuevas sin validarlas.</summary>
public static class CategoryJobs
{
    public static bool IsCategory(string name) =>
        name.Equals("categorias", StringComparison.OrdinalIgnoreCase) ||
        name.Equals("articulos_categorias", StringComparison.OrdinalIgnoreCase);

    public static bool EnsureEntities(AppConfig config)
    {
        bool changed = false;
        foreach (var canonical in CanonicalEntities.Create().Where(e => IsCategory(e.Name)))
        {
            var existing = config.Entities.FirstOrDefault(e => e.Name.Equals(canonical.Name, StringComparison.OrdinalIgnoreCase));
            if (existing is null) { config.Entities.Add(canonical); changed = true; continue; }
            foreach (var column in canonical.Columns)
                if (!existing.Columns.Any(c => c.Name.Equals(column.Name, StringComparison.OrdinalIgnoreCase)))
                { existing.Columns.Add(column); changed = true; }
        }
        return changed;
    }

    public static int EnsureForFarmatic(AppConfig config)
    {
        EnsureEntities(config);
        int added = 0;
        foreach (var entity in config.Entities.Where(e => IsCategory(e.Name)))
        {
            var preset = SqlTemplates.All.Single(t => t.SystemType == "farmatic" &&
                t.Entity.Equals(entity.Name, StringComparison.OrdinalIgnoreCase));
            foreach (var pharmacy in config.Pharmacies.Where(p => p.SystemType.Equals("farmatic", StringComparison.OrdinalIgnoreCase)))
            {
                if (config.Jobs.Any(j => j.PharmacyId == pharmacy.Id && j.EntityId == entity.Id)) continue;
                var job = new SyncJob
                {
                    PharmacyId = pharmacy.Id, EntityId = entity.Id,
                    Sql = preset.FullSql, FullSql = preset.FullSql,
                    Mode = "snapshot", EveryMinutes = preset.SuggestedEveryMinutes,
                    Enabled = false, BatchSize = 1000, ReplayMinutes = 0, SafetyDelayMinutes = 0
                };
                Validation.Query(job);
                config.Jobs.Add(job);
                added++;
            }
        }
        return added;
    }
}
