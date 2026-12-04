package ai.gemies.bloom

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import bloom.gemies.devicedetails.AgentGrantRow
import bloom.gemies.devicedetails.DeviceDetails
import bloom.gemies.devicedetails.DeviceInfoRow
import bloom.gemies.devicedetails.DevicePermissionRow
import bloom.gemies.devicesoverview.DevicesOverview
import bloom.gemies.devicesoverview.PhoneRow
import bloom.gemies.generalsettings.GeneralSettingChoice
import bloom.gemies.generalsettings.GeneralSelectPreference
import bloom.gemies.generalsettings.GeneralSettings
import bloom.gemies.localmodelssettings.LocalModelRow
import bloom.gemies.localmodelssettings.LocalModelsSettings
import bloom.gemies.localmodelssettings.LocalRuntimeNotice
import bloom.gemies.personalizationsettings.PersonalizationPreference
import bloom.gemies.personalizationsettings.PersonalizationSettings
import bloom.gemies.personalizationsettings.PreferenceChoice
import bloom.gemies.proactivesettings.ProactiveSettings
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import so.oxy.bloom.islands.BloomHostedSlot
import so.oxy.bloom.islands.IslandRegistry

private typealias Send = (String, String) -> Unit
private typealias Panel = @Composable (Send) -> Unit

/** The same typed Bloom layouts and indexed host children that iOS renders. */
internal object GemieSettingsPanels {
    fun register() {
        register("DevicesOverview", ::overview)
        register("DeviceDetails", ::details)
        register("ProactiveSettings", ::proactive)
        register("PersonalizationSettings", ::personalization)
        register("GeneralSettings", ::general)
        register("LocalModelsSettings", ::localModels)
    }

    private fun register(name: String, decode: (JSONObject) -> Panel) {
        IslandRegistry.register(name) { raw, send ->
            val content = remember(raw) {
                try { decode(JSONObject(raw)) } catch (_: JSONException) { null }
            }
            content?.invoke(send)
        }
    }
}

private fun JSONObject.slot(): @Composable () -> Unit {
    val index = getInt("index")
    val width = getDouble("width").toFloat()
    val height = getDouble("height").toFloat()
    return { BloomHostedSlot(index, width, height) }
}

private fun <T> JSONArray.mapRows(read: (JSONObject) -> T): List<T> =
    List(length()) { read(getJSONObject(it)) }

private fun phone(row: JSONObject) =
    PhoneRow(row.getString("id"), row.getString("name"), row.getString("os"), row.getJSONObject("icon").slot())

private fun overview(data: JSONObject): Panel {
    val local = data.optJSONObject("localPhone")?.let(::phone)
    val other = data.getJSONArray("otherDevices").mapRows(::phone)
    val placeholder = data.getJSONObject("placeholder").slot()
    val feedback = data.optJSONObject("feedback")?.slot()
    return { send ->
        DevicesOverview(
            thisDevice = data.optString("thisDevice"), paired = data.optString("paired"),
            isNative = data.optBoolean("isNative"), localPhone = local, localLoading = data.optBoolean("localLoading"),
            connectLabel = data.optString("connectLabel"), connectDescription = data.optString("connectDescription"),
            connectDisabled = data.optBoolean("connectDisabled"), otherDevices = other, loading = data.optBoolean("loading"),
            loadFailed = data.optBoolean("loadFailed"), loadFailedLabel = data.optString("loadFailedLabel"),
            retryLabel = data.optString("retryLabel"), emptyLabel = data.optString("emptyLabel"),
            emptyDescription = data.optString("emptyDescription"), placeholder = placeholder, feedback = feedback,
            onOpen = { send("open", JSONObject.quote(it)) }, onConnect = { send("connect", "null") },
            onRetry = { send("retry", "null") },
        )
    }
}

private fun details(data: JSONObject): Panel {
    val info = data.getJSONArray("info").mapRows { DeviceInfoRow(it.getString("label"), it.getString("value")) }
    val permissions = data.getJSONArray("permissions").mapRows {
        DevicePermissionRow(it.getString("id"), it.getString("label"), it.getString("detail"), it.getBoolean("enabled"))
    }
    val agents = data.getJSONArray("agents").mapRows {
        AgentGrantRow(it.getString("id"), it.getString("label"), it.getJSONObject("avatar").slot(), it.getBoolean("enabled"))
    }
    val back = data.getJSONObject("back").slot()
    val note = data.getJSONObject("note").slot()
    val feedback = data.optJSONObject("feedback")?.slot()
    return { send ->
        DeviceDetails(
            name = data.optString("name"), info = info, permissionsTitle = data.optString("permissionsTitle"),
            permissions = permissions, agentsTitle = data.optString("agentsTitle"), agents = agents,
            noAgents = data.optString("noAgents"), editable = data.optBoolean("editable"), back = back,
            note = note, feedback = feedback, disconnectLabel = data.optString("disconnectLabel"), busy = data.optBoolean("busy"),
            onPermission = { id, enabled -> send("permission", JSONArray().put(id).put(enabled).toString()) },
            onAgent = { id, enabled -> send("agent", JSONArray().put(id).put(enabled).toString()) },
            onDisconnect = { send("disconnect", "null") },
        )
    }
}

private fun proactive(data: JSONObject): Panel {
    val placeholder = data.optJSONObject("placeholder")?.slot()
    return { send ->
        ProactiveSettings(
            loading = data.optBoolean("loading"), unavailable = data.optBoolean("unavailable"), placeholder = { placeholder?.invoke() },
            errorLabel = data.optString("errorLabel"), sectionTitle = data.optString("sectionTitle"),
            alertLabel = data.optString("alertLabel"), alertDescription = data.optString("alertDescription"),
            limitsLabel = data.optString("limitsLabel"), limitsDescription = data.optString("limitsDescription"),
            enabled = data.optBoolean("enabled"), onChange = { enabled -> send("onChange", enabled.toString()) },
        )
    }
}

private fun personalization(data: JSONObject): Panel {
    val rows = data.getJSONArray("rows").mapRows { row ->
        PersonalizationPreference(
            id = row.getString("id"),
            title = row.getString("title"),
            description = row.getString("description"),
            value = row.getString("value"),
            choices = row.getJSONArray("choices").mapRows { item ->
                PreferenceChoice(value = item.getString("value"), label = item.getString("label"))
            },
        )
    }
    return { send ->
        PersonalizationSettings(rows = rows, onChange = { id, value ->
            send("onChange", JSONObject().put("id", id).put("value", value).toString())
        })
    }
}

private fun JSONObject.generalSelect() = GeneralSelectPreference(
    label = getString("label"), value = getString("value"),
    choices = getJSONArray("choices").mapRows { GeneralSettingChoice(it.getString("value"), it.getString("label")) },
)

private fun general(data: JSONObject): Panel {
    val plan = data.optJSONObject("plan")?.slot()
    val haptics = data.getJSONObject("hapticsControl").slot()
    val logout = data.optJSONObject("logoutControl")?.slot()
    val appearance = data.getJSONObject("appearance").generalSelect()
    val accent = data.getJSONObject("accent").generalSelect()
    return { send ->
        GeneralSettings(
            plan = plan, limitsLabel = data.getString("limitsLabel"),
            creditBalance = if (data.isNull("creditBalance")) null else data.getString("creditBalance"),
            manageLimits = data.getString("manageLimits"), onLimits = { send("onLimits", "null") },
            appLabel = data.getString("appLabel"), languageLabel = data.getString("languageLabel"),
            languageDescription = data.getString("languageDescription"), languages = data.getString("languages"),
            onLanguage = { send("onLanguage", "null") },
            appearance = appearance, onAppearance = { send("onAppearance", JSONObject.quote(it)) },
            accent = accent, onAccent = { send("onAccent", JSONObject.quote(it)) },
            hapticsLabel = data.getString("hapticsLabel"),
            hapticsDescription = if (data.isNull("hapticsDescription")) null else data.getString("hapticsDescription"),
            hapticsControl = haptics, logoutLabel = data.getString("logoutLabel"), logoutControl = logout,
        )
    }
}

private fun localModels(data: JSONObject): Panel {
    val endpoint = data.optJSONObject("endpointField")?.slot()
    val name = data.optJSONObject("nameField")?.slot()
    val notices = data.getJSONArray("notices").mapRows {
        LocalRuntimeNotice(it.getString("id"), it.getString("title"), it.getString("detail"))
    }
    val models = data.getJSONArray("models").mapRows {
        LocalModelRow(it.getString("id"), it.getJSONObject("valueField").slot())
    }
    return { send ->
        LocalModelsSettings(
            description = data.getString("description"), consentLabel = data.getString("consentLabel"),
            consentHint = data.getString("consentHint"), enabled = data.getBoolean("enabled"),
            endpointLabel = data.getString("endpointLabel"), endpointHint = data.getString("endpointHint"),
            endpointField = { endpoint?.invoke() }, nameLabel = data.getString("nameLabel"),
            nameHint = data.getString("nameHint"), nameField = { name?.invoke() },
            status = data.getString("status"), testLabel = data.getString("testLabel"),
            testing = data.getBoolean("testing"), notices = notices, modelsTitle = data.getString("modelsTitle"),
            modelsHint = data.getString("modelsHint"), models = models,
            onConsent = { send("onConsent", it.toString()) }, onTest = { send("onTest", "null") },
        )
    }
}
