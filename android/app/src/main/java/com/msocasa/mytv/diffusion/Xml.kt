package com.msocasa.mytv.diffusion

import org.w3c.dom.Document
import org.w3c.dom.Element
import org.w3c.dom.Node
import org.xml.sax.InputSource
import java.io.StringReader
import javax.xml.parsers.DocumentBuilderFactory

/** Outils XML minimaux pour l'UPnP : echappement et lecture par nom local (espaces de noms ignores). */
object Xml {
    /** Echappe & < > " ' (texte et attributs). Les accents restent tels quels (UTF-8). */
    fun echapper(texte: String): String {
        val sb = StringBuilder(texte.length + 16)
        for (c in texte) {
            when (c) {
                '&' -> sb.append("&amp;")
                '<' -> sb.append("&lt;")
                '>' -> sb.append("&gt;")
                '"' -> sb.append("&quot;")
                '\'' -> sb.append("&apos;")
                else -> sb.append(c)
            }
        }
        return sb.toString()
    }

    /** Analyse un document venu du reseau local : espaces de noms, pas de DTD ni d'entites externes. */
    fun analyser(xml: String): Document {
        val f = DocumentBuilderFactory.newInstance()
        f.isNamespaceAware = true
        f.isExpandEntityReferences = false
        for ((nom, valeur) in listOf(
            "http://apache.org/xml/features/disallow-doctype-decl" to true,
            "http://xml.org/sax/features/external-general-entities" to false,
            "http://xml.org/sax/features/external-parameter-entities" to false,
        )) {
            try { f.setFeature(nom, valeur) } catch (_: Exception) { /* analyseur Android : sans objet */ }
        }
        // Certains televiseurs prefixent un BOM ou des blancs avant <?xml.
        val propre = xml.trimStart('﻿', ' ', '\r', '\n', '\t')
        return f.newDocumentBuilder().parse(InputSource(StringReader(propre)))
    }

    fun nomLocal(n: Node): String = n.localName ?: n.nodeName.substringAfter(':')

    fun enfants(e: Element, nom: String? = null): List<Element> {
        val res = ArrayList<Element>()
        val l = e.childNodes
        for (i in 0 until l.length) {
            val n = l.item(i)
            if (n is Element && (nom == null || nomLocal(n) == nom)) res.add(n)
        }
        return res
    }

    fun enfant(e: Element, nom: String): Element? = enfants(e, nom).firstOrNull()

    fun texte(e: Element, nom: String): String? = enfant(e, nom)?.textContent?.trim()?.ifEmpty { null }

    /** Premier descendant (profondeur d'abord) portant ce nom local. */
    fun descendant(e: Element, nom: String): Element? {
        for (c in enfants(e)) {
            if (nomLocal(c) == nom) return c
            descendant(c, nom)?.let { return it }
        }
        return null
    }
}
