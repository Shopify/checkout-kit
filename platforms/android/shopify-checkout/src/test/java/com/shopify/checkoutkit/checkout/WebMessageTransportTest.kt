package com.shopify.checkoutkit.checkout
import android.net.Uri
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import com.shopify.checkoutkit.internal.web.WebMessageListenerAdapter
import com.shopify.checkoutkit.internal.web.WebMessageListenerTransport
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.any
import org.mockito.kotlin.anyOrNull
import org.mockito.kotlin.argumentCaptor
import org.mockito.kotlin.isNull
import org.mockito.kotlin.mock
import org.mockito.kotlin.never
import org.mockito.kotlin.verify
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class WebMessageTransportTest {

    private val webView = mock<WebView>()

    @Test
    fun `listener adapter forwards string payload, origin, and frame metadata`() {
        var receivedMessage: String? = null
        var receivedOrigin: String? = null
        var receivedFromMainFrame: Boolean? = null
        val listener = WebMessageListenerAdapter { message, sourceOrigin, isMainFrame ->
            receivedMessage = message
            receivedOrigin = sourceOrigin
            receivedFromMainFrame = isMainFrame
        }

        dispatchMessage(
            listener,
            WebMessageCompat("hello"),
            sourceOrigin = Uri.parse("https://checkout.shopify.com"),
            isMainFrame = false,
        )

        assertThat(receivedMessage).isEqualTo("hello")
        assertThat(receivedOrigin).isEqualTo("https://checkout.shopify.com")
        assertThat(receivedFromMainFrame).isFalse()
    }

    @Test
    fun `listener adapter ignores null string payload`() {
        var received = false
        val listener = WebMessageListenerAdapter { _, _, _ -> received = true }
        val message: String? = null

        dispatchMessage(listener, WebMessageCompat(message))

        assertThat(received).isFalse()
    }

    @Test
    fun `listener adapter ignores non-string payload`() {
        var received = false
        val listener = WebMessageListenerAdapter { _, _, _ -> received = true }

        dispatchMessage(listener, WebMessageCompat(byteArrayOf(1)))

        assertThat(received).isFalse()
    }

    @Test
    fun `send evaluates the response hook on the main thread`() {
        val response = """{"jsonrpc":"2.0","id":"1","result":{"message":"it's ready"}}"""

        Thread {
            WebMessageListenerTransport.send(webView, "EmbeddedCheckoutProtocol", response)
        }.apply {
            start()
            join()
        }

        verify(webView, never()).evaluateJavascript(any(), any())

        shadowOf(Looper.getMainLooper()).runToEndOfTasks()

        val script = argumentCaptor<String>()
        verify(webView).evaluateJavascript(script.capture(), isNull())
        assertThat(script.firstValue).contains("window.EmbeddedCheckoutProtocol.postMessage")
        assertThat(script.firstValue).contains(
            """JSON.parse('{"jsonrpc":"2.0","id":"1","result":{"message":"it\'s ready"}}')"""
        )
    }

    @Test
    fun `send queued before detach does not evaluate the response hook`() {
        Thread {
            WebMessageListenerTransport.send(webView, "EmbeddedCheckoutProtocol", """{"jsonrpc":"2.0","id":"1"}""")
        }.apply {
            start()
            join()
        }

        // The WebView is destroyed, and its listener removed, before the queued reply runs.
        WebMessageListenerTransport.detach(webView, "EmbeddedCheckoutProtocolConsumer")
        shadowOf(Looper.getMainLooper()).idle()

        verify(webView, never()).evaluateJavascript(any(), anyOrNull())
    }

    @Test
    fun `send escapes backslashes and line breaks in the response`() {
        val response = "{\n\"path\":\"C:\\\\tmp's\"\r\n}"

        WebMessageListenerTransport.send(webView, "EmbeddedCheckoutProtocol", response)

        val script = argumentCaptor<String>()
        verify(webView).evaluateJavascript(script.capture(), isNull())
        assertThat(script.firstValue).contains(
            """JSON.parse('{\n"path":"C:\\\\tmp\'s"\r\n}')"""
        )
    }

    private fun dispatchMessage(
        listener: WebMessageListenerAdapter,
        message: WebMessageCompat,
        sourceOrigin: Uri = Uri.EMPTY,
        isMainFrame: Boolean = true,
    ) {
        listener.onPostMessage(
            webView,
            message,
            sourceOrigin,
            isMainFrame,
            mock<JavaScriptReplyProxy>(),
        )
    }
}
