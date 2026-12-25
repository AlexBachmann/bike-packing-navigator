import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HomeViewModel } from '../../features';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink],
  providers: [HomeViewModel],
  templateUrl: './home.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent implements OnInit {
  readonly vm = inject(HomeViewModel);

  ngOnInit(): void {
    this.vm.applySeo();
  }
}
