package com.pat.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.GaiaDtos.GaiaLink;
import com.pat.controller.dto.GaiaDtos.GaiaTable;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GaiaProxyServiceTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void keepsSourceIdExactInCsvAndJson() {
        GaiaTable csv = GaiaProxyService.toTable("""
                source_id,ra,dec
                2625971754456885248,279.23,38.78
                """, 10, mapper);
        assertEquals(List.of("source_id", "ra", "dec"), csv.columns());
        assertEquals("2625971754456885248", csv.rows().get(0).get(0));

        GaiaTable json = GaiaProxyService.toTable("""
                {"metadata":[{"name":"source_id"},{"name":"ra"}],"data":[[2625971754456885248,1.5]]}
                """, 10, mapper);
        assertEquals("2625971754456885248", json.rows().get(0).get(0));
        assertEquals("1.5", json.rows().get(0).get(1));
    }

    @Test
    void rejectsUnsafeAdqlAndForeignJobUrls() {
        assertThrows(GaiaProxyException.class, () -> GaiaProxyService.validateAdql("DELETE FROM gaiadr4.gaia_source"));
        assertThrows(GaiaProxyException.class, () -> GaiaProxyService.validateAdql("SELECT TOP 1 source_id FROM gaiadr4.gaia_source;"));
        assertThrows(GaiaProxyException.class, () -> GaiaProxyService.validateAdql("SELECT * FROM tap_upload.t"));
        assertEquals("SELECT TOP 1 source_id FROM gaiadr4.gaia_source",
                GaiaProxyService.validateAdql("  SELECT TOP 1 source_id FROM gaiadr4.gaia_source  "));
        assertEquals("SELECT TOP 20 source_id, phot_g_mean_mag, radial_velocity FROM gaia.dr3lite",
                GaiaProxyService.rewriteForMirror(
                        "SELECT TOP 20 source_id, phot_g_mean_mag, bp_rp, radial_velocity FROM gaiadr4.gaia_source"));

        assertNull(GaiaProxyService.jobIdFromLocation("https://evil.example/tap-server/tap/async/abcd1234"));
        assertEquals("abcd1234", GaiaProxyService.jobIdFromLocation("/tap-server/tap/async/abcd1234"));
        assertThrows(GaiaProxyException.class, () -> GaiaProxyService.resolveGaia("https://evil.example/tap-server/tap/sync"));
    }

    @Test
    void parsesAvailabilityJobAndDataLink() {
        assertTrue(GaiaProxyService.parseAvailability("<availability><available>true</available></availability>").available());
        assertFalse(GaiaProxyService.parseAvailability("<availability><available>false</available></availability>").available());
        assertEquals("COMPLETED", GaiaProxyService.parseJob("""
                <uws:job><uws:phase>COMPLETED</uws:phase><uws:errorSummary><uws:message>ok</uws:message></uws:errorSummary></uws:job>
                """, "abcd1234").phase());
        assertEquals("missing column", GaiaProxyService.votableError(
                "<VOTABLE><INFO name=\"QUERY_STATUS\" value=\"ERROR\">missing column</INFO></VOTABLE>"));

        List<GaiaLink> links = GaiaProxyService.parseDataLink("""
                <VOTABLE><RESOURCE><TABLE>
                <FIELD name="ID"/><FIELD name="access_url"/><FIELD name="description"/>
                <DATA><TABLEDATA><TR>
                  <TD>2625971754456885248</TD>
                  <TD>https://gea.esac.esa.int/data-server/data?RETRIEVAL_TYPE=MEAN_SPECTRUM_XP&amp;ID=1</TD>
                  <TD>XP mean spectrum</TD>
                </TR></TABLEDATA></DATA>
                </TABLE></RESOURCE></VOTABLE>
                """);
        assertEquals(1, links.size());
        assertEquals("MEAN_SPECTRUM_XP", links.get(0).retrievalType());
        assertEquals("2625971754456885248", links.get(0).id());
        assertTrue(links.get(0).accessUrl().startsWith("https://gea.esac.esa.int/data-server/"));
    }
}
