package expo.modules.billpdf

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

class BillPdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SolvantaBillPdf")

    AsyncFunction("recognizePages") Coroutine { uri: String ->
      withContext(Dispatchers.IO) {
        val context = checkNotNull(appContext.reactContext)
        val picked = Uri.parse(uri)
        val file = File(checkNotNull(picked.path)).canonicalFile
        require(picked.scheme == "file" && file.toPath().startsWith(context.cacheDir.canonicalFile.toPath()))
        require(file.length() in 1L..(8L * 1024 * 1024))

        val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        val renderer = try {
          PdfRenderer(descriptor)
        } catch (error: Exception) {
          descriptor.close()
          throw error
        }
        renderer.use { pdf ->
          require(pdf.pageCount in 1..3)
          val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
          try {
            (0 until pdf.pageCount).map { index ->
              pdf.openPage(index).use { page ->
                val scale = 2600f / maxOf(page.width, page.height)
                val bitmap = Bitmap.createBitmap(
                  (page.width * scale).roundToInt().coerceAtLeast(1),
                  (page.height * scale).roundToInt().coerceAtLeast(1),
                  Bitmap.Config.ARGB_8888
                )
                try {
                  bitmap.eraseColor(Color.WHITE)
                  val transform = Matrix().apply { setScale(scale, scale) }
                  page.render(bitmap, null, transform, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                  val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)))
                  text.textBlocks.flatMap { block ->
                    block.lines.flatMap { line ->
                      line.elements.mapNotNull { element ->
                        element.boundingBox?.let { bounds ->
                          mapOf(
                            "text" to element.text,
                            "frame" to mapOf(
                              "left" to bounds.left,
                              "top" to bounds.top,
                              "width" to bounds.width(),
                              "height" to bounds.height()
                            )
                          )
                        }
                      }
                    }
                  }
                } finally {
                  bitmap.recycle()
                }
              }
            }
          } finally {
            recognizer.close()
          }
        }
      }
    }
  }
}
