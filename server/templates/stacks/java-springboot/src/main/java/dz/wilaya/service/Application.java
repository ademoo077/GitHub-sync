package dz.wilaya.service;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
@RestController
public class Application {
  public record AuditPayload(@NotBlank @Size(max = 120) String action) {}

  public static void main(String[] args) {
    SpringApplication.run(Application.class, args);
  }

  @GetMapping("/api/v1/status")
  public Map<String, String> status() {
    return Map.of(
        "stack", "Spring Boot 4.2.1 / Java 25 LTS",
        "arch", System.getProperty("os.arch"));
  }

  @PostMapping("/api/v1/audit")
  @ResponseStatus(HttpStatus.CREATED)
  public Map<String, Object> recordAudit(@Valid @RequestBody AuditPayload payload) {
    return Map.of("accepted", true, "action", payload.action());
  }
}
