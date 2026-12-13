package com.msocasa.mytv.diffusion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

// US-49 CA3 : SSDP et description UPnP.
class SsdpDescriptionTest {

    @Test
    fun `CA3 la requete M-SEARCH cherche un MediaRenderer 1 en multicast`() {
        val r = Ssdp.requete()
        assertTrue(r.startsWith("M-SEARCH * HTTP/1.1\r\n"))
        assertTrue(r.contains("HOST: 239.255.255.250:1900\r\n"))
        assertTrue(r.contains("MAN: \"ssdp:discover\"\r\n"))
        assertTrue(r.contains("ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n"))
        assertTrue(r.contains("MX: 2\r\n"))
        assertTrue(r.endsWith("\r\n\r\n"))
    }

    @Test
    fun `CA3 analyse des reponses SSDP`() {
        val ok = Ssdp.analyser(
            "HTTP/1.1 200 OK\r\nCache-Control: max-age=1800\r\nlocation: http://192.168.50.20:1830/desc.xml\r\n" +
                "st: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:abc::urn:schemas-upnp-org:device:MediaRenderer:1\r\nSERVER: webOS\r\n\r\n",
        )!!
        assertEquals("http://192.168.50.20:1830/desc.xml", ok.location)
        assertEquals("uuid:abc::urn:schemas-upnp-org:device:MediaRenderer:1", ok.usn)
        assertEquals("webOS", ok.serveur)
        // Annonce NOTIFY alive acceptee, byebye et autres types ignores.
        assertEquals("http://h/d.xml", Ssdp.analyser("NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\nNTS: ssdp:alive\r\nLOCATION: http://h/d.xml\r\n\r\n")!!.location)
        assertNull(Ssdp.analyser("NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\nNTS: ssdp:byebye\r\nLOCATION: http://h/d.xml\r\n\r\n"))
        assertNull(Ssdp.analyser("HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\nLOCATION: http://h/d.xml\r\n\r\n"))
        assertNull(Ssdp.analyser("HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n"))
        assertNull(Ssdp.analyser("HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nLOCATION: file:///etc/passwd\r\n\r\n"))
        assertNull(Ssdp.analyser("M-SEARCH * HTTP/1.1\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n"))
    }

    @Test
    fun `CA3 le chercheur SSDP envoie M-SEARCH et ne garde que les MediaRenderer`() {
        FauxSsdp { listOf("http://127.0.0.1:9/a.xml", "http://127.0.0.1:9/b.xml") }.use { faux ->
            val recus = CopyOnWriteArrayList<String>()
            ChercheurSsdp(cible = faux.adresse).use { c ->
                c.rechercher(dureeMs = 700, envoisMs = listOf(0, 300)) { recus.add(it.location) }
            }
            assertEquals(2, faux.requetes.size)
            assertTrue(faux.requetes[0].contains("ST: urn:schemas-upnp-org:device:MediaRenderer:1"))
            assertEquals(listOf("http://127.0.0.1:9/a.xml", "http://127.0.0.1:9/b.xml"), recus.distinct())
        }
    }

    @Test
    fun `CA3 fermer interrompt une recherche en cours`() {
        FauxSsdp { emptyList() }.use { faux ->
            val c = ChercheurSsdp(cible = faux.adresse)
            val debut = System.currentTimeMillis()
            Thread { Thread.sleep(200); c.close() }.start()
            c.rechercher(dureeMs = 10_000) {}
            assertTrue(System.currentTimeMillis() - debut < 3000)
        }
    }

    @Test
    fun `CA3 description - nom, modele et URL de controle (racine, chemins absolus)`() {
        FauxTeleviseur().use { tv ->
            val d = Description.analyser(ClientSoap().lire(tv.location), tv.location)
            assertEquals("Salon & Cuisine <LG>", d.nom)
            assertEquals("uuid:faux-tv-1", d.udn)
            assertEquals("LG Electronics OLED55C3", d.modele)
            assertEquals("urn:schemas-upnp-org:service:AVTransport:1", d.avTransport.type)
            assertEquals("http://127.0.0.1:${tv.port}/ctl/av", d.avTransport.controle)
            assertEquals("http://127.0.0.1:${tv.port}/ctl/rc", d.renderingControl!!.controle)
            assertEquals("http://127.0.0.1:${tv.port}/ctl/cm", d.connectionManager!!.controle)
        }
    }

    @Test
    fun `CA3 description - MediaRenderer embarque et URLBase avec chemins relatifs`() {
        FauxTeleviseur(embarque = true, urlBase = true).use { tv ->
            val d = Description.analyser(ClientSoap().lire(tv.location), tv.location)
            assertEquals("uuid:faux-tv-1", d.udn)
            assertEquals("Salon & Cuisine <LG>", d.nom)
            assertEquals("http://127.0.0.1:${tv.port}/ctl/av", d.avTransport.controle)
        }
        // Relatif sans URLBase : resolu contre LOCATION.
        assertEquals("http://10.0.0.2:8080/upnp/control/av", Description.resoudre("http://10.0.0.2:8080/upnp/desc.xml", "control/av"))
        assertEquals("http://10.0.0.2:8080/av", Description.resoudre("http://10.0.0.2:8080/upnp/desc.xml", "/av"))
    }

    @Test
    fun `CA3 description sans AVTransport ou avec DTD refusee`() {
        try {
            Description.analyser("<root xmlns=\"urn:schemas-upnp-org:device-1-0\"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><UDN>uuid:x</UDN></device></root>", "http://h/")
            fail("sans AVTransport")
        } catch (_: IllegalArgumentException) { }
        try {
            Description.analyser("<?xml version=\"1.0\"?><!DOCTYPE r [<!ENTITY x SYSTEM \"file:///etc/hostname\">]><root><device>&x;</device></root>", "http://h/")
            fail("DTD acceptee")
        } catch (_: Exception) { }
    }

    @Test
    fun `CA3 modele - fabricant non repete`() {
        assertEquals("Samsung QE55Q80", Description.modele("Samsung Electronics", "Samsung QE55Q80"))
        assertEquals("LG Electronics OLED55C3", Description.modele("LG Electronics", "OLED55C3"))
        assertEquals("X", Description.modele(null, "X"))
        assertNull(Description.modele(null, null))
    }
}
