using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;

public static class CardExtract {
    static string Col(double[] c) { if (c == null) return "none"; return string.Format("#{0:x2}{1:x2}{2:x2}", (int)Math.Round(c[0]*255), (int)Math.Round(c[1]*255), (int)Math.Round(c[2]*255)); }
    public static string Run(string[] files) {
        var sb = new StringBuilder();
        int page = 0;
        foreach (var f in files) {
            page++;
            MapExtract.Paths.Clear(); MapExtract.Labels.Clear();
            MapExtract.Parse(File.ReadAllText(f, Encoding.GetEncoding(28591)));
            sb.AppendLine("=== PAGE " + page + " paths=" + MapExtract.Paths.Count + " labels=" + MapExtract.Labels.Count);
            var colors = MapExtract.Paths.GroupBy(p => Col(p.Fill) + " " + p.Op).Select(g => g.Key + " x" + g.Count());
            sb.AppendLine("fills: " + string.Join(", ", colors));
            // icon candidates: small painted shapes
            var shapes = new List<double[]>(); var shapeCol = new List<string>();
            foreach (var p in MapExtract.Paths) {
                if (p.Subs.Count == 0) continue;
                double minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
                foreach (var s in p.Subs) foreach (var pt in s) { minx = Math.Min(minx, pt[0]); miny = Math.Min(miny, pt[1]); maxx = Math.Max(maxx, pt[0]); maxy = Math.Max(maxy, pt[1]); }
                if (maxx - minx > 60 || maxy - miny > 60) continue; // icons are small
                shapes.Add(new double[]{ (minx+maxx)/2, (miny+maxy)/2, maxx-minx, maxy-miny }); shapeCol.Add(Col(p.Fill));
            }
            // merge consecutive two-line labels
            var labs = MapExtract.Labels;
            var merged = new List<PLabel>();
            for (int i = 0; i < labs.Count; i++) {
                var L = labs[i];
                if (merged.Count > 0) {
                    var P = merged[merged.Count - 1];
                    if (Math.Abs(L.X - P.X) < 2 && L.Y - P.Y > 0 && L.Y - P.Y < P.Size * 1.4) { P.Text = P.Text + " " + L.Text; continue; }
                }
                var M = new PLabel(); M.Text = L.Text; M.X = L.X; M.Y = L.Y; M.Size = L.Size; merged.Add(M);
            }
            foreach (var L in merged) {
                var hits = new Dictionary<string, int>();
                for (int k = 0; k < shapes.Count; k++) {
                    var s = shapes[k];
                    if (s[0] > L.X + 120 && s[0] < L.X + 260 && Math.Abs(s[1] - L.Y) < 30) {
                        if (!hits.ContainsKey(shapeCol[k])) hits[shapeCol[k]] = 0; hits[shapeCol[k]]++;
                    }
                }
                sb.AppendLine(string.Format("  '{0}' @({1:F0},{2:F0}) icon colors: {3}", L.Text, L.X, L.Y, string.Join(" ", hits.Select(h => h.Key + "x" + h.Value))));
            }
        }
        return sb.ToString();
    }
}
