using Nexora.Host;
using Xunit;

namespace Nexora.Host.Tests;

public class EyesTests
{
    /// <summary>A grey dialog with drawn rectangles, the way programs without accessible controls look.</summary>
    static Picture Paint(int width, int height, byte background, params (int X, int Y, int W, int H, byte Shade)[] boxes)
    {
        var pixels = new byte[width * height * 4];
        void Fill(int x0, int y0, int w, int h, byte shade)
        {
            for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) pixels.AsSpan((y * width + x) * 4, 4).Fill(shade);
        }
        Fill(0, 0, width, height, background);
        foreach (var b in boxes) Fill(b.X, b.Y, b.W, b.H, b.Shade);
        return new Picture(pixels, width, height, new Rect(1000, 500, width, height));
    }

    [Fact]
    public void Finds_fields_and_tick_boxes_where_they_are_on_the_screen()
    {
        var found = Boxes.Find(Paint(400, 200, 240, (99, 19, 122, 24, 100), (100, 20, 120, 22, 255), (99, 59, 15, 15, 80), (100, 60, 13, 13, 255)));
        Assert.Contains(found, b => b.Bounds == new Rect(1100, 520, 120, 22) && b.Shade == 255);
        Assert.Contains(found, b => b.Bounds == new Rect(1100, 560, 13, 13));
    }

    [Fact]
    public void Letters_inside_do_not_hide_a_button_and_lines_or_pictures_are_none()
    {
        var found = Boxes.Find(Paint(400, 200, 240, (50, 50, 150, 24, 200), (90, 58, 3, 9, 0), (96, 58, 3, 9, 0), (105, 58, 8, 2, 0), (10, 120, 300, 2, 0)));
        Assert.Equal(new Rect(1050, 550, 150, 24), Assert.Single(found).Bounds);
    }

    /// <summary>The opening of a cabinet fills a whole pane: no field is that high, so it is found only when a drawing is read.</summary>
    [Fact]
    public void A_drawing_has_larger_areas_than_a_form()
    {
        var picture = Paint(400, 300, 240, (20, 20, 360, 260, 60), (24, 24, 170, 252, 180), (198, 24, 178, 120, 180));
        Assert.DoesNotContain(Boxes.Find(picture), b => b.Bounds.Height > 90);
        var openings = Boxes.Find(picture, int.MaxValue);
        Assert.Contains(openings, b => b.Bounds == new Rect(1024, 524, 170, 252) && b.Color.Equals("#b4b4b4", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(openings, b => b.Bounds == new Rect(1198, 524, 178, 120));
    }

    [Theory]
    [InlineData(100, 116, 1)] // two words of one line
    [InlineData(100, 150, 2)] // two buttons side by side
    public void Words_of_one_line_are_joined_and_neighbours_are_not(int right, int next, int lines) =>
        Assert.Equal(lines, LineReader.Joined([new Rect(20, 10, right - 20, 40), new Rect(next, 11, 60, 38)]).Count);

    [Theory]
    [InlineData("مامألا", "الأمام")]
    [InlineData("نآلا Blender 5.3 حتف", "فتح Blender 5.3 الآن")]
    [InlineData("New World", "New World")]
    public void Arabic_lines_are_turned_into_reading_order_and_latin_names_stay(string seen, string read) => Assert.Equal(read, LineReader.ReadingOrder(seen));

    [Fact]
    public void A_letter_seen_twice_counts_once_unless_a_gap_is_between()
    {
        // Classes: 0 gap, 1 "o", 2 "k", 3 space (the last one, not in the list).
        float[] steps = [0, 1, 0, 0, /**/ 0, 1, 0, 0, /**/ 1, 0, 0, 0, /**/ 0, 1, 0, 0, /**/ 0, 0, 0, 1, /**/ 0, 0, 1, 0];
        Assert.Equal(("oo k", 1.0), LineReader.Decode(steps, 4, ["o", "k"]));
    }
}
